"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Issue, IssueLiveMessage } from "@/features/issues";
import type { RelayLiveMessage } from "@/features/relay";
import { type WorkflowLiveMessage, runPasses } from "@/features/workflow";
import { type Employee } from "@/features/staff";
import { type Approval, type Bubble, type WorkLiveMessage, parseServerTime } from "@/features/work";
import { useLive } from "@/shared/live";
import {
  type AskStage,
  type Point,
  type Pose,
  type Script,
  type Standing,
  BASE_KINDS,
  askingStage,
  baseKind,
  baseScript,
  chatKey,
  handoffScript,
  PASS_BUBBLE,
  passScript,
  leaveScript,
  pickChat,
  reportScene,
  shouldReplace,
  waveScript,
  walkMs,
} from "../model/choreography";
import { DOOR, inLounge } from "../model/layout";
import { handoffOrder, meetingSeats, noteSnapshot, speechBubble, startsHandoff } from "../model/meeting";
import { relayPass } from "../model/relayPass";

/** What the map draws for one character. */
export type ActorView = {
  emp: Employee;
  pos: Point;
  /** length of the current walk (CSS transition), ms */
  dur: number;
  walking: boolean;
  facingLeft: boolean;
  pose: Pose;
  /** the scene's own bubble (work bubbles and questions are layered on top by the map) */
  bubble?: Bubble;
  /** how long an open question has waited (see askingStage) */
  asking?: AskStage;
  /** walking out after leaving the company: no longer clickable */
  leaving: boolean;
  /** bumps each time a report is dropped in the box (keys the 📄 animation) */
  drop?: number;
};

/** How long to wait after a task ends before deciding between a walk to the report box and a ✅ at the desk:
 * the employee's status (idle, or working on the next task) arrives in its own message around the same time. */
export const REPORT_SETTLE_MS = 1500;
/** A newcomer is shown at the door this long before walking in. */
export const FIRST_FRAME_MS = 60;
/** How often the director looks for two resting colleagues to chat (a random time in this range). */
export const CHAT_EVERY_MS: [number, number] = [10_000, 20_000];

type Actor = ActorView & {
  script?: Script;
  step: number;
  timer?: ReturnType<typeof setTimeout>;
  bubbleTimer?: ReturnType<typeof setTimeout>;
  dropTimer?: ReturnType<typeof setTimeout>;
  sceneTimer?: ReturnType<typeof setTimeout>;
  /** report box place while reporting (0–2), so people line up instead of standing on each other */
  slot?: number;
  /** the walk under way: from where, since when (Date.now), for how long */
  walk?: { from: Point; at: number; ms: number };
  standing: Standing;
  /** standing key: a change re-issues the base script */
  key: string;
  started: boolean;
};

const keyOf = (s: Standing) => `${baseKind(s)}:${s.desk}:${s.asking ?? ""}:${s.meeting ?? ""}`;

/**
 * The director: holds every character's position and script on the floor and plays the scripts step by step.
 * Lives outside React (timers), the map reads it with useSyncExternalStore.
 */
export class Stage {
  private actors = new Map<number, Actor>();
  private listeners = new Set<() => void>();
  private snapshot: ActorView[] = [];
  private order: number[] = [];
  /** after the first sync, anyone new on the roster was just hired */
  private synced = false;
  /** ids on the roster at the last sync */
  private roster = new Set<number>();
  /** less motion: no walking animation, no strolling about, no small talk (only bubbles) */
  private reduced = false;
  private chatTimer?: ReturnType<typeof setTimeout>;
  /** when each pair last chatted (chatKey → ms) */
  private recentChats = new Map<string, number>();

  constructor(private rng: () => number = Math.random) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.snapshot;

  private changed() {
    this.snapshot = this.order.flatMap((id) => {
      const a = this.actors.get(id);
      return a
        ? [
            {
              emp: a.emp,
              pos: a.pos,
              dur: a.dur,
              walking: a.walking,
              facingLeft: a.facingLeft,
              pose: a.pose,
              bubble: a.bubble,
              asking: a.standing.asking,
              leaving: a.leaving,
              drop: a.drop,
            },
          ]
        : [];
    });
    this.listeners.forEach((fn) => fn());
  }

  /** Bring the cast in line with the roster and everyone's standing state (work, question, rest). */
  sync(employees: Employee[], asking: Map<number, Approval>, now: number, seats: Map<number, number> = new Map()) {
    let dirty = false;
    const ids = new Set(employees.map((e) => e.id));
    this.roster = ids;
    // whoever left the roster says goodbye and walks out of the door (removed on `exit`)
    for (const a of this.actors.values())
      if (!ids.has(a.emp.id) && !a.leaving) {
        a.leaving = true;
        clearTimeout(a.sceneTimer);
        this.play(a, leaveScript(), true);
        dirty = true;
      }
    const leavers = this.order.filter((id) => !ids.has(id) && this.actors.get(id)?.leaving);
    const order = [...employees.map((e) => e.id), ...leavers];
    if (order.join() !== this.order.join()) dirty = true;
    this.order = order;
    for (const emp of employees) {
      const q = asking.get(emp.id);
      const standing: Standing = {
        status: emp.status,
        desk: emp.desk,
        asking: q ? askingStage(parseServerTime(q.created_at), now) : undefined,
        meeting: seats.get(emp.id),
      };
      let a = this.actors.get(emp.id);
      if (!a) {
        a = {
          emp,
          pos: DOOR,
          dur: 0,
          walking: false,
          facingLeft: false,
          pose: "stand",
          step: 0,
          standing,
          key: "",
          started: false,
          leaving: false,
        };
        this.actors.set(emp.id, a);
        if (this.synced) this.welcome(emp.id);
      }
      const isNew = !a.started;
      if (a.emp !== emp) dirty = true;
      a.emp = emp;
      a.standing = standing;
      const key = keyOf(standing);
      if (key !== a.key) {
        a.key = key;
        const first = !a.started;
        a.started = true;
        // the base state moved on: it takes over from the old base script, but not from a scene in progress
        let next = baseScript(standing, this.rng, first);
        // work just ended (done, failed or cancelled): stand by the desk a moment, a report walk may follow (taskEnded)
        if ((a.script?.kind === "work" || a.script?.kind === "meet") && next.kind === "stroll")
          next = { ...next, steps: [{ do: "wait", ms: REPORT_SETTLE_MS + 300 }, ...next.steps] };
        if (isNew) {
          // drawn at the door first, so the walk in shows (otherwise they would pop up at the desk)
          const start = next;
          a.timer = setTimeout(() => {
            this.play(a, start, true);
            this.changed();
          }, FIRST_FRAME_MS);
        } else this.play(a, next, !!a.script && BASE_KINDS.includes(a.script.kind));
        dirty = true;
      }
    }
    if (!this.synced) this.scheduleChat();
    this.synced = true;
    // only on a real change: a new snapshot on every call would re-render the map forever
    if (dirty) this.changed();
  }

  /** Someone new came in through the door: colleagues resting in the lounge wave at them. */
  private welcome(newcomer: number) {
    for (const a of this.actors.values())
      if (a.emp.id !== newcomer && !a.leaving && a.script?.kind === "stroll" && !a.walking && inLounge(a.pos))
        this.play(a, waveScript(DOOR, this.rng));
  }

  /**
   * A task of `id` ended. A moment later (once the status has caught up), walk to the report box,
   * or, if the next task already started, just show a ✅ at the desk.
   */
  taskEnded(id: number, outcome: "done" | "failed") {
    const a = this.actors.get(id);
    if (!a || a.leaving) return;
    clearTimeout(a.sceneTimer);
    a.sceneTimer = setTimeout(() => {
      if (a.leaving || this.actors.get(id) !== a) return;
      // with less motion nobody walks to the box: the ✅ shows where they are
      // the first free place at the box (all taken: the first one)
      const taken = new Set([...this.actors.values()].filter((o) => o !== a && o.script?.kind === "report").map((o) => o.slot));
      const slot = [0, 1, 2].find((n) => !taken.has(n)) ?? 0;
      const scene = reportScene(outcome, this.reduced || a.standing.status === "working", slot);
      if ("desk" in scene) this.say(a, scene.desk, 3000);
      else if (this.play(a, scene.script)) a.slot = slot;
      this.changed();
    }, REPORT_SETTLE_MS);
  }

  /** Someone said something in a meeting: the start of it over their head (the minutes are on the board). */
  spoke(id: number, text: string) {
    const a = this.actors.get(id);
    if (!a || a.leaving) return;
    this.say(a, { text: speechBubble(text), tone: "work" }, 6000);
    this.changed();
  }

  /** A plan was approved: the lead stops by each assignee's desk (only people still on the floor). */
  handoff(leadId: number, assignees: number[]) {
    const lead = this.actors.get(leadId);
    if (!lead || lead.leaving) return;
    const desks = assignees.flatMap((id) => {
      const a = this.actors.get(id);
      return a && !a.leaving ? [a.standing.desk] : [];
    });
    if (desks.length > 0 && this.play(lead, handoffScript(desks))) this.changed();
  }

  /** 🔗 A relay moved on: `fromId` carries the 📄 to `toId`'s desk instead of going to the report box. */
  relayPass(fromId: number, toId: number) {
    const from = this.actors.get(fromId);
    if (!from || from.leaving) return;
    // in place of the report walk for the step that just ended (this is where its result goes), and like it a
    // moment later: by then their status has caught up and their work script has ended
    clearTimeout(from.sceneTimer);
    from.sceneTimer = setTimeout(() => {
      if (from.leaving || this.actors.get(fromId) !== from) return;
      const to = this.actors.get(toId);
      const walk = !this.reduced && to && !to.leaving && to !== from;
      if (!walk || !this.play(from, passScript(to.standing.desk))) this.say(from, PASS_BUBBLE, 3000);
      this.changed();
    }, REPORT_SETTLE_MS);
  }

  private say(a: Actor, bubble: Bubble, ms: number) {
    clearTimeout(a.bubbleTimer);
    a.bubble = bubble;
    a.bubbleTimer = setTimeout(() => {
      a.bubble = undefined;
      this.changed();
    }, ms);
  }

  /** Start `script` for `a` if it may take over (or `force`). */
  private play(a: Actor, script: Script, force = false): boolean {
    if (!force && !shouldReplace(a.script, script, baseKind(a.standing))) return false;
    clearTimeout(a.timer);
    // cut short mid-walk: carry on from where they really are now (the CSS transition is there too)
    if (a.walking) a.pos = this.here(a);
    const prev = a.script;
    a.script = script;
    // a chat needs two: when one is called away (to work, a question…), the other stops too
    if (prev?.kind === "chat" && prev.with !== undefined && script !== prev) {
      const p = this.actors.get(prev.with);
      if (p?.script?.kind === "chat" && p.script.with === a.emp.id) this.play(p, baseScript(p.standing, this.rng), true);
    }
    a.step = 0;
    a.walking = false;
    a.walk = undefined;
    a.pose = "stand"; // each script sets its own pose
    this.run(a);
    return true;
  }

  /** Run steps until one that takes time. */
  private run(a: Actor) {
    const s = a.script;
    if (!s) return;
    while (a.step < s.steps.length) {
      const st = s.steps[a.step];
      if (st.do === "walk") {
        const ms = walkMs(a.pos, st.to);
        if (ms < 25 || this.reduced) {
          a.dur = 0;
          a.pos = st.to;
          a.step++;
          continue;
        }
        if (Math.abs(st.to.x - a.pos.x) > 1) a.facingLeft = st.to.x < a.pos.x;
        a.dur = ms;
        a.walking = true;
        a.walk = { from: a.pos, at: Date.now(), ms };
        a.pos = st.to;
        a.timer = setTimeout(() => {
          a.walking = false;
          a.step++;
          this.run(a);
          this.changed();
        }, ms);
        return;
      }
      if (st.do === "wait") {
        a.timer = setTimeout(() => {
          a.step++;
          this.run(a);
          this.changed();
        }, st.ms);
        return;
      }
      if (st.do === "exit") {
        if (this.roster.has(a.emp.id)) {
          // an older roster (a re-sync that crossed the removal) still lists them: the floor follows the roster
          a.leaving = false;
          a.key = "";
          a.script = undefined;
          clearTimeout(a.bubbleTimer);
          a.bubble = undefined; // not still saying goodbye
          this.play(a, baseScript(a.standing, this.rng));
          return;
        }
        this.stop(a);
        this.actors.delete(a.emp.id);
        this.order = this.order.filter((id) => id !== a.emp.id);
        return;
      }
      if (st.do === "say") {
        this.say(a, st.bubble, st.ms);
      } else if (st.do === "drop") {
        a.drop = (a.drop ?? 0) + 1;
        clearTimeout(a.dropTimer);
        a.dropTimer = setTimeout(() => {
          a.drop = undefined;
          this.changed();
        }, 1200);
      } else if (st.do === "face") {
        if (Math.abs(st.toward.x - a.pos.x) > 1) a.facingLeft = st.toward.x < a.pos.x;
      } else if (st.do === "pose") {
        a.pose = st.pose;
      }
      a.step++;
    }
    this.finished(a);
  }

  /** A script ran out: work and questions hold their pose; everything else goes back to the base state. */
  private finished(a: Actor) {
    const s = a.script;
    if (s && (s.kind === "work" || s.kind === "ask" || s.kind === "meet")) return;
    a.script = undefined;
    // with less motion, resting people stay where they are instead of hopping from spot to spot
    if (this.reduced && baseKind(a.standing) === "stroll") return;
    a.timer = setTimeout(() => {
      this.play(a, baseScript(a.standing, this.rng));
      this.changed();
    }, 0);
  }

  /** Where a walking character is right now (the walk's target is already in `pos`). */
  private here(a: Actor): Point {
    const w = a.walk;
    if (!w) return a.pos;
    const t = Math.min(1, Math.max(0, (Date.now() - w.at) / w.ms));
    return { x: w.from.x + (a.pos.x - w.from.x) * t, y: w.from.y + (a.pos.y - w.from.y) * t };
  }

  private stop(a: Actor) {
    clearTimeout(a.timer);
    clearTimeout(a.bubbleTimer);
    clearTimeout(a.dropTimer);
    clearTimeout(a.sceneTimer);
  }

  /** Turn less motion on or off. Off again: whoever stood still resumes strolling. */
  setReduced(on: boolean) {
    if (on === this.reduced) return;
    this.reduced = on;
    if (on) {
      for (const a of this.actors.values()) {
        if (a.script?.kind === "chat") {
          // stop talking, stay where they are (resting people stand still with less motion)
          clearTimeout(a.timer);
          if (a.walking) a.pos = this.here(a);
          a.walking = false;
          a.dur = 0;
          a.walk = undefined;
          a.script = undefined;
        } else if (a.walking) {
          // finish the walk at once: no gliding across the floor
          clearTimeout(a.timer);
          a.walking = false;
          a.dur = 0;
          a.walk = undefined;
          a.step++;
          this.run(a);
        }
      }
    } else {
      for (const a of this.actors.values())
        if (!a.script && !a.leaving && a.started) this.play(a, baseScript(a.standing, this.rng));
    }
    this.changed();
  }

  /** Now and then, two colleagues resting in the lounge meet and swap emoji (decoration, see pickChat). */
  private scheduleChat() {
    clearTimeout(this.chatTimer);
    const [lo, hi] = CHAT_EVERY_MS;
    this.chatTimer = setTimeout(() => {
      this.maybeChat(Date.now());
      this.scheduleChat();
    }, lo + this.rng() * (hi - lo));
  }

  maybeChat(now: number) {
    if (this.reduced) return;
    const cast = [...this.actors.values()].filter((a) => !a.leaving);
    const chat = pickChat(
      cast.map((a) => ({ id: a.emp.id, pos: a.pos, kind: a.script?.kind, walking: a.walking, roleEmoji: a.emp.role_emoji })),
      now,
      this.rng,
      this.recentChats,
    );
    if (!chat) return;
    this.recentChats.set(chatKey(chat), now);
    for (const id of [chat.a, chat.b]) {
      const a = this.actors.get(id);
      if (a) this.play(a, chat.scripts[id]);
    }
    this.changed();
  }

  dispose() {
    clearTimeout(this.chatTimer);
    this.recentChats.clear();
    this.actors.forEach((a) => this.stop(a));
    this.actors.clear();
    this.order = [];
    this.synced = false;
  }
}

/** Every character on the floor, as the director currently has them. */
const TALK = new Set(["meeting_open", "meeting_opinion", "meeting_close"]);

export function useDirector(
  employees: Employee[],
  asking: Map<number, Approval>,
  lessMotion = false,
  issues: Issue[] = [],
): ActorView[] {
  const [stage] = useState(() => new Stage());
  const seats = useMemo(() => meetingSeats(issues), [issues]);
  // the last status seen per issue: a plan starting (planned → in_progress) sends the lead round the desks
  const seen = useRef(new Map<number, Issue["status"]>());
  useEffect(() => {
    noteSnapshot(seen.current, issues);
  }, [issues]);

  useLayoutEffect(() => {
    stage.setReduced(lessMotion);
  }, [stage, lessMotion]);
  const [now, setNow] = useState(() => Date.now());

  // questions turn to the door after a while: re-check the stages now and then (only while someone is asking)
  const someoneAsking = asking.size > 0;
  useEffect(() => {
    if (!someoneAsking) return;
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, [someoneAsking]);

  // before paint: never draw one frame with the old cast (someone removed still there, a newcomer missing)
  useLayoutEffect(() => {
    stage.sync(employees, asking, Math.max(now, Date.now()), seats);
  }, [stage, employees, asking, now, seats]);

  useEffect(() => () => stage.dispose(), [stage]);

  // a finished task sends its employee to the report box (the stage ignores people it does not know)
  // (a meeting turn is not: they are in the meeting room and the meeting goes on)
  // the last step seen per relay: a relay moving on sends the previous runner to the next one's desk
  const relaySteps = useRef(new Map<number, number>());
  // likewise for 🧩 workflow runs: a node starting sends someone done before it to its employee's desk (a
  // branch: one person can carry to one desk at a time, the last pass wins)
  const runStates = useRef(new Map<number, Record<string, string>>());
  useLive<WorkLiveMessage | IssueLiveMessage | RelayLiveMessage | WorkflowLiveMessage>((m) => {
    if (m.type === "task" && (m.task.status === "done" || m.task.status === "failed") && !TALK.has(m.task.kind))
      stage.taskEnded(m.task.employee_id, m.task.status);
    else if (m.type === "meeting_note") stage.spoke(m.note.speaker_id, m.note.text);
    else if (m.type === "issue") {
      if (startsHandoff(seen.current, m.issue)) stage.handoff(m.issue.lead_id!, handoffOrder(m.issue));
    } else if (m.type === "relay") {
      const pass = relayPass(relaySteps.current, m.relay);
      if (pass) stage.relayPass(pass.from, pass.to);
    } else if (m.type === "run") {
      for (const pass of runPasses(runStates.current, m.run)) stage.relayPass(pass.from, pass.to);
    }
  });

  return useSyncExternalStore(stage.subscribe, stage.getSnapshot, stage.getSnapshot);
}
