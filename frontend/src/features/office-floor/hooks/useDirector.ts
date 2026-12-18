"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { Employee } from "@/features/staff";
import { type Approval, type Bubble, parseServerTime } from "@/features/work";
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
  shouldReplace,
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
};

type Actor = ActorView & {
  script?: Script;
  step: number;
  timer?: ReturnType<typeof setTimeout>;
  bubbleTimer?: ReturnType<typeof setTimeout>;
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
        ? [{ emp: a.emp, pos: a.pos, dur: a.dur, walking: a.walking, facingLeft: a.facingLeft, pose: a.pose, bubble: a.bubble, asking: a.standing.asking }]
        : [];
    });
    this.listeners.forEach((fn) => fn());
  }

  /** Bring the cast in line with the roster and everyone's standing state (work, question, rest). */
  sync(employees: Employee[], asking: Map<number, Approval>, now: number) {
    let dirty = false;
    const ids = new Set(employees.map((e) => e.id));
    for (const [id, a] of this.actors)
      if (!ids.has(id)) {
        this.stop(a);
        this.actors.delete(id);
        dirty = true;
      }
    const order = employees.map((e) => e.id);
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
        a = { emp, pos: DOOR, dur: 0, walking: false, facingLeft: false, pose: "stand", step: 0, standing, key: "", started: false };
        this.actors.set(emp.id, a);
      }
      if (a.emp !== emp) dirty = true;
      a.emp = emp;
      a.standing = standing;
      const key = keyOf(standing);
      if (key !== a.key) {
        a.key = key;
        const first = !a.started;
        a.started = true;
        // the base state moved on: it takes over from the old base script, but not from a scene in progress
        const next = baseScript(standing, this.rng, first);
        this.play(a, next, !!a.script && BASE_KINDS.includes(a.script.kind));
        dirty = true;
      }
    }
    // only on a real change: a new snapshot on every call would re-render the map forever
    if (dirty) this.changed();
  }

  /** Start `script` for `a` if it may take over (or `force`). */
  private play(a: Actor, script: Script, force = false): boolean {
    if (!force && !shouldReplace(a.script, script, baseKind(a.standing))) return false;
    clearTimeout(a.timer);
    a.script = script;
    a.step = 0;
    a.walking = false;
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
      if (st.do === "say") {
        clearTimeout(a.bubbleTimer);
        a.bubble = st.bubble;
        a.bubbleTimer = setTimeout(() => {
          a.bubble = undefined;
          this.changed();
        }, st.ms);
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

  private stop(a: Actor) {
    clearTimeout(a.timer);
    clearTimeout(a.bubbleTimer);
  }

  dispose() {
    this.actors.forEach((a) => this.stop(a));
    this.actors.clear();
    this.order = [];
  }
}

/** Every character on the floor, as the director currently has them. */
export function useDirector(employees: Employee[], asking: Map<number, Approval>): ActorView[] {
  const [stage] = useState(() => new Stage());
  const [now, setNow] = useState(() => Date.now());

  // questions turn to the door after a while: re-check the stages now and then
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    stage.sync(employees, asking, now);
  }, [stage, employees, asking, now]);

  useEffect(() => () => stage.dispose(), [stage]);

  return useSyncExternalStore(stage.subscribe, stage.getSnapshot, stage.getSnapshot);
}
