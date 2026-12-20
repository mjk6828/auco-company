import type { WorkflowDraft, WorkflowEdge, WorkflowNode } from "../types";
import { MAX_CONDITIONS, forward, isConditional, tidyBranch, whenOf } from "./branch";
import { MAX_EDGES, MAX_NODES, nextNodeId } from "./graph";

/** 📋 the list lays steps out like the backend's draft (work/domain/workflow_draft.py `LEFT, TOP, COLUMN`): one row,
 * left to right, so a list-made recipe and a ✨ draft look the same on the 🧩 picture. */
export const STEP_LEFT = 40;
export const STEP_TOP = 40;
export const STEP_GAP = 260;

type Picture = Pick<WorkflowDraft, "nodes" | "edges">;

/** The step ids in order when the picture is one straight line (no branches, no joins, nothing apart; one step or
 * none counts too), else null: then only the 🧩 picture can change the order. ↩ 다시 arrows back to an earlier step
 * don't break the line (the arrow on from such a step is its 그 밖에); a forward arrow with a condition does (that
 * 갈림길 chooses between steps: the 🧩 picture). */
export function chainOf(nodes: Pick<WorkflowNode, "id">[], all: WorkflowEdge[]): string[] | null {
  if (nodes.length === 0) return all.length === 0 ? [] : null;
  const edges = forward(all);
  if (edges.length !== nodes.length - 1) return null;
  if (edges.some((e) => whenOf(e) !== "")) return null;
  const ids = new Set(nodes.map((n) => n.id));
  if (all.some((e) => e.again && (!ids.has(e.source) || !ids.has(e.target)))) return null;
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

/** The order to show the steps in, branches or not: every forward arrow points down the list (↩ 다시 arrows point
 * up); steps as far along go top to bottom, then left to right, as on the picture. A loop (which saving refuses)
 * falls back to picture order. */
export function orderOf(nodes: Pick<WorkflowNode, "id" | "x" | "y">[], edges: WorkflowEdge[]): string[] {
  const ids = new Set(nodes.map((n) => n.id));
  const inner = forward(edges).filter((e) => ids.has(e.source) && ids.has(e.target));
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

/** The steps in `order` as one line: arrows top to bottom, and laid out again in one row. The ↩ 다시 arrows in
 * `back` stay while they still point to an earlier step (else they go); the arrow on from a step with one is its
 * 그 밖에 once its condition is written. */
export function fromChain(nodes: WorkflowNode[], order: string[], back: WorkflowEdge[] = []): Picture {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const kept = order.filter((id) => byId.has(id));
  const at = new Map(kept.map((id, i) => [id, i]));
  const again = back.filter(
    (e) => e.again && at.has(e.source) && at.has(e.target) && at.get(e.target)! < at.get(e.source)!,
  );
  let edges: WorkflowEdge[] = [...kept.slice(1).map((id, i) => ({ source: kept[i], target: id })), ...again];
  for (const s of new Set(again.map((e) => e.source))) edges = tidyBranch(edges, s);
  return {
    nodes: kept.map((id, i) => ({ ...byId.get(id)!, x: STEP_LEFT + i * STEP_GAP, y: STEP_TOP })),
    edges,
  };
}

const backOf = (d: Pick<WorkflowDraft, "edges">) => d.edges.filter((e) => e.again);

/** ↑ (-1) / ↓ (+1): only for a one-line recipe; at either end it stays. A ↩ 다시 that would point down goes. */
export function moveStep(d: WorkflowDraft, id: string, by: -1 | 1): WorkflowDraft {
  const order = chainOf(d.nodes, d.edges);
  if (!order) return d;
  const i = order.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return d;
  const next = [...order];
  [next[i], next[j]] = [next[j], next[i]];
  return { ...d, ...fromChain(d.nodes, next, backOf(d)) };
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
  return { ...d, ...fromChain([...d.nodes, step], next, backOf(d)) };
}

/** 🗑 a step of a one-line recipe (the last one left stays); the steps around it are joined up again, and its ↩
 * 다시 arrows (from it or back to it) go. */
export function removeStep(d: WorkflowDraft, id: string): WorkflowDraft {
  const order = chainOf(d.nodes, d.edges);
  if (!order || order.length <= 1 || !order.includes(id)) return d;
  // a removed 결과물 step means the last step again (its id may be given to a new step later)
  const deliverable = d.deliverable === id ? null : d.deliverable;
  const back = backOf(d).filter((e) => e.source !== id && e.target !== id);
  return { ...d, deliverable, ...fromChain(d.nodes.filter((n) => n.id !== id), order.filter((x) => x !== id), back) };
}

// ---------- ↩ 다시 하기 on a step card ----------

/** ↩ the step's arrows back (a card shows one row each). */
export function againOf(d: Pick<WorkflowDraft, "edges">, id: string): WorkflowEdge[] {
  return d.edges.filter((e) => e.again && e.source === id);
}

/** Why ＋ ↩ 다시 하기 can't be added to this step of a one-line recipe (null: it can). */
export function cannotAddAgain(d: WorkflowDraft, id: string): string | null {
  const order = chainOf(d.nodes, d.edges);
  if (!order) return "갈래가 있는 레시피는 🧩 그림에서 그려요.";
  const i = order.indexOf(id);
  if (i <= 0) return "첫 단계에는 돌아갈 앞 단계가 없어요.";
  if (order.slice(0, i).every((t) => d.edges.some((e) => e.source === id && e.target === t))) {
    return "앞 단계마다 이미 ↩ 다시가 있어요.";
  }
  if (d.edges.length >= MAX_EDGES) return `화살표는 ${MAX_EDGES}개까지예요.`;
  if (d.edges.filter(isConditional).length >= MAX_CONDITIONS) return `조건이 있는 화살표는 ${MAX_CONDITIONS}개까지예요.`;
  return null;
}

/** ＋ ↩ 다시 하기: back to the first step not taken yet (the owner can pick another), waiting for its condition
 * (saving is refused until it has one). */
export function addAgain(d: WorkflowDraft, id: string): WorkflowDraft {
  const order = chainOf(d.nodes, d.edges);
  if (!order || cannotAddAgain(d, id)) return d;
  const target = order.slice(0, order.indexOf(id)).find((t) => !d.edges.some((e) => e.source === id && e.target === t))!;
  const edge: WorkflowEdge = { source: id, target, when: "", otherwise: false, again: true };
  return { ...d, edges: tidyBranch([...d.edges, edge], id) };
}
