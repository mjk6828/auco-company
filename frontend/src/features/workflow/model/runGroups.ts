/** 최근 실행, grouped: recipe → research (🙋 runs that went on from the same report) → runs.
 * docs/specs/2026-12-26-run-groups.md */

import type { WorkflowRun } from "../types";
import { isActive, needsOwner, pickedNames } from "./run";
import { madeLabel } from "./shelf";

export interface Research {
  /** The run that did the research. It may be older than the list. */
  id: number;
  /** When it was started (null: not in the list). */
  at: string | null;
  /** Its recipe lets the owner pick 🙋: shown under a 🔎 line. */
  picks: boolean;
  runs: WorkflowRun[];
}

export interface RunGroup {
  key: string;
  title: string;
  workflowId: number | null;
  research: Research[];
  /** Something works or waits for the owner: never shown folded. */
  busy: boolean;
}

/** `runs`: newest first. The group (and in it the research) with the newest run comes first. `recipes`: the ones still
 * there. */
export function groupRuns(runs: WorkflowRun[], recipes: ReadonlySet<number>): RunGroup[] {
  const groups = new Map<string, RunGroup>();
  for (const r of runs) {
    // a deleted recipe's runs lose its number, but only once they are read again: go by its name for all of them
    const key = r.workflow_id === null || !recipes.has(r.workflow_id) ? `t:${r.title}` : `w:${r.workflow_id}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, title: r.title, workflowId: r.workflow_id, research: [], busy: false }));
    const id = r.again_of ?? r.id;
    let s = g.research.find((x) => x.id === id);
    if (!s) g.research.push((s = { id, at: null, picks: false, runs: [] }));
    s.runs.push(r);
    if (r.id === id) s.at = r.created_at;
    s.picks ||= r.nodes.some((n) => n.choose) || pickedNames(r) !== "";
    g.busy ||= isActive(r) || needsOwner(r);
  }
  return [...groups.values()];
}

/** "🔎 오늘 오후 1:37 조사 · 글 2편": counts what was picked and gone on with. */
export function researchLabel(s: Research, blog: boolean, now = new Date()): string {
  const n = s.runs.filter((r) => pickedNames(r)).length;
  const what = s.at ? `${madeLabel(s.at, now)} 조사` : `조사 #${s.id}`;
  return `🔎 ${what}${n ? ` · ${blog ? `글 ${n}편` : `${n}개`}` : ""}`;
}

/** What tells a run apart from its neighbours: what was picked (agent output: text only), else how far it is, else
 * (a recipe without 🙋) when it was started. */
export function runName(r: WorkflowRun, s: Research, blog: boolean, now = new Date()): string {
  const picked = pickedNames(r);
  if (picked) return picked;
  if (!s.picks) return madeLabel(r.created_at, now);
  const thing = blog ? "글감" : "후보";
  const picks = r.nodes.filter((n) => n.choose).map((n) => r.states[n.id]);
  if (picks.includes("waiting") && r.status !== "cancelled") return `${thing} 고를 차례`;
  if (picks.some((x) => x === "running" || x === "pending") && r.status !== "cancelled")
    return r.status === "running" ? "조사하는 중" : r.status === "waiting" ? "조사 중 확인 기다림" : "조사하다 멈춤";
  if (picks.some((x) => x === "failed")) return "조사하다 멈춤";
  if (picks.some((x) => x === "done" || x === "waiting")) return `${thing} 고르지 않음`;
  return r.status === "cancelled" ? "조사하다 그만둠" : madeLabel(r.created_at, now); // 🔀 went another way
}

/** The newest run of this research to pick again from (as the backend's `can_pick_again`), or null. */
export function againFrom(s: Research): WorkflowRun | null {
  const can = (r: WorkflowRun) =>
    !isActive(r) && r.nodes.some((n) => n.choose && r.states[n.id] === "done" && r.edges.some((e) => e.source === n.id && !e.again));
  return s.runs.find(can) ?? null;
}

/** This recipe's runs keep it from being picked again (as the backend's `_working`): working, or waiting for anything
 * but a 🙋 pick. */
export function isWorking(g: RunGroup): boolean {
  return g.research.some((s) => s.runs.some((r) => isActive(r) && !onlyWaitsForPick(r)));
}

function onlyWaitsForPick(r: WorkflowRun): boolean {
  const waiting = r.nodes.filter((n) => r.states[n.id] === "waiting" || r.states[n.id] === "pick");
  return r.status === "waiting" && waiting.every((n) => n.choose && r.states[n.id] === "waiting");
}
