import type { WorkflowDraft, WorkflowEdge, WorkflowNode } from "../types";
import { MAX_NODES, nextNodeId } from "./graph";

/** 📋 the list lays steps out like the backend's draft (work/domain/workflow_draft.py `LEFT, TOP, COLUMN`): one row,
 * left to right, so a list-made recipe and a ✨ draft look the same on the 🧩 picture. */
export const STEP_LEFT = 40;
export const STEP_TOP = 40;
export const STEP_GAP = 260;

type Picture = Pick<WorkflowDraft, "nodes" | "edges">;

/** The step ids in order when the picture is one straight line (no branches, no joins, nothing apart; one step or
 * none counts too), else null: then only the 🧩 picture can change the order. */
export function chainOf(nodes: Pick<WorkflowNode, "id">[], edges: WorkflowEdge[]): string[] | null {
  if (nodes.length === 0) return edges.length === 0 ? [] : null;
  if (edges.length !== nodes.length - 1) return null;
  const ids = new Set(nodes.map((n) => n.id));
  const next = new Map<string, string>();
  const hasParent = new Set<string>();
  for (const e of edges) {
    if (!ids.has(e.source) || !ids.has(e.target) || e.source === e.target) return null;
    if (next.has(e.source) || hasParent.has(e.target)) return null; // a branch or a join
    next.set(e.source, e.target);
    hasParent.add(e.target);
  }
  const starts = nodes.filter((n) => !hasParent.has(n.id));
  if (starts.length !== 1) return null;
  const out: string[] = [];
  const seen = new Set<string>();
  for (let at: string | undefined = starts[0].id; at !== undefined; at = next.get(at)) {
    if (seen.has(at)) return null;
    seen.add(at);
    out.push(at);
  }
  return out.length === nodes.length ? out : null;
}

/** The order to show the steps in, branches or not: every arrow points down the list; steps as far along go top to
 * bottom, then left to right, as on the picture. A loop (which saving refuses) falls back to picture order. */
export function orderOf(nodes: Pick<WorkflowNode, "id" | "x" | "y">[], edges: WorkflowEdge[]): string[] {
  const ids = new Set(nodes.map((n) => n.id));
  const inner = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  const depth = new Map(nodes.map((n) => [n.id, 0]));
  const before = new Map(nodes.map((n) => [n.id, 0]));
  for (const e of inner) before.set(e.target, before.get(e.target)! + 1);
  const ready = nodes.filter((n) => before.get(n.id) === 0).map((n) => n.id);
  let placed = 0;
  while (ready.length) {
    const at = ready.shift()!;
    placed++;
    for (const e of inner) {
      if (e.source !== at) continue;
      depth.set(e.target, Math.max(depth.get(e.target)!, depth.get(at)! + 1));
      const left = before.get(e.target)! - 1;
      before.set(e.target, left);
      if (left === 0) ready.push(e.target);
    }
  }
  const loop = placed !== nodes.length;
  return [...nodes]
    .sort(
      (a, b) =>
        (loop ? 0 : depth.get(a.id)! - depth.get(b.id)!) || a.y - b.y || a.x - b.x || a.id.localeCompare(b.id),
    )
    .map((n) => n.id);
}

/** The steps in `order` as one line: arrows top to bottom, and laid out again in one row. */
export function fromChain(nodes: WorkflowNode[], order: string[]): Picture {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const kept = order.filter((id) => byId.has(id));
  return {
    nodes: kept.map((id, i) => ({ ...byId.get(id)!, x: STEP_LEFT + i * STEP_GAP, y: STEP_TOP })),
    edges: kept.slice(1).map((id, i) => ({ source: kept[i], target: id })),
  };
}

/** ↑ (-1) / ↓ (+1): only for a one-line recipe; at either end it stays. */
export function moveStep(d: WorkflowDraft, id: string, by: -1 | 1): WorkflowDraft {
  const order = chainOf(d.nodes, d.edges);
  if (!order) return d;
  const i = order.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return d;
  const next = [...order];
  [next[i], next[j]] = [next[j], next[i]];
  return { ...d, ...fromChain(d.nodes, next) };
}

/** ＋ 단계 넣기 at `at` (0: first … length: last): an empty step for the step before it's employee (the first step's
 * when put first; `fallback` when there is none). Only for a one-line recipe, up to `MAX_NODES`. */
export function insertStep(d: WorkflowDraft, at: number, fallback: number | null): WorkflowDraft {
  const order = chainOf(d.nodes, d.edges);
  if (!order || d.nodes.length >= MAX_NODES || at < 0 || at > order.length) return d;
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const near = order[at - 1] ?? order[0];
  const employee = near !== undefined ? (byId.get(near)!.employee_id ?? fallback) : fallback;
  const step: WorkflowNode = { id: nextNodeId(d.nodes), employee_id: employee, prompt: "", confirm: false, x: 0, y: 0 };
  const next = [...order.slice(0, at), step.id, ...order.slice(at)];
  return { ...d, ...fromChain([...d.nodes, step], next) };
}

/** 🗑 a step of a one-line recipe (the last one left stays); the steps around it are joined up again. */
export function removeStep(d: WorkflowDraft, id: string): WorkflowDraft {
  const order = chainOf(d.nodes, d.edges);
  if (!order || order.length <= 1 || !order.includes(id)) return d;
  // a removed 결과물 step means the last step again (its id may be given to a new step later)
  const deliverable = d.deliverable === id ? null : d.deliverable;
  return { ...d, deliverable, ...fromChain(d.nodes.filter((n) => n.id !== id), order.filter((x) => x !== id)) };
}
