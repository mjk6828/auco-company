"use client";

import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { Employee } from "@/features/staff";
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
  leaveScript,
  reportScene,
  shouldReplace,
  waveScript,
  walkMs,
} from "../model/choreography";
import { DOOR } from "../model/layout";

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

type Actor = ActorView & {
  script?: Script;
  step: number;
  timer?: ReturnType<typeof setTimeout>;
  bubbleTimer?: ReturnType<typeof setTimeout>;
  dropTimer?: ReturnType<typeof setTimeout>;
  sceneTimer?: ReturnType<typeof setTimeout>;
  /** the walk under way: from where, since when (Date.now), for how long */
  walk?: { from: Point; at: number; ms: number };
  standing: Standing;
  /** standing key: a change re-issues the base script */
  key: string;
  started: boolean;
};

const keyOf = (s: Standing) => `${baseKind(s)}:${s.desk}:${s.asking ?? ""}`;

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
  sync(employees: Employee[], asking: Map<number, Approval>, now: number) {
    let dirty = false;
    const ids = new Set(employees.map((e) => e.id));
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
        // work just ended: stand by the desk a moment, a report walk may follow (see taskEnded)
        if (a.script?.kind === "work" && next.kind === "stroll")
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
    this.synced = true;
    // only on a real change: a new snapshot on every call would re-render the map forever
    if (dirty) this.changed();
  }

  /** Someone new came in through the door: colleagues resting in the lounge wave at them. */
  private welcome(newcomer: number) {
    for (const a of this.actors.values())
      if (a.emp.id !== newcomer && !a.leaving && a.script?.kind === "stroll") this.play(a, waveScript(DOOR, this.rng));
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
      const scene = reportScene(outcome, a.standing.status === "working");
      if ("desk" in scene) this.say(a, scene.desk, 3000);
      else this.play(a, scene.script);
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
    a.script = script;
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
        if (ms < 25) {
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
    if (s && (s.kind === "work" || s.kind === "ask")) return;
    a.script = undefined;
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

  dispose() {
    this.actors.forEach((a) => this.stop(a));
    this.actors.clear();
    this.order = [];
    this.synced = false;
  }
}

/** Every character on the floor, as the director currently has them. */
export function useDirector(employees: Employee[], asking: Map<number, Approval>): ActorView[] {
  const [stage] = useState(() => new Stage());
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
    stage.sync(employees, asking, Math.max(now, Date.now()));
  }, [stage, employees, asking, now]);

  useEffect(() => () => stage.dispose(), [stage]);

  // a finished task sends its employee to the report box (the stage ignores people it does not know)
  useLive<WorkLiveMessage>((m) => {
    if (m.type === "task" && (m.task.status === "done" || m.task.status === "failed"))
      stage.taskEnded(m.task.employee_id, m.task.status);
  });

  return useSyncExternalStore(stage.subscribe, stage.getSnapshot, stage.getSnapshot);
}
