import type { Task } from "@/features/work";
import type { FieldGuide, NodeState, RunRating, Workflow, WorkflowDraft, WorkflowEdge, WorkflowNode, WorkflowRun } from "../types";
import { forward, fullEdge } from "./branch";
import { formatOf } from "./exportResult";
import { MAX_BLANK_VALUE, MAX_LONG_VALUE, blanksOf, own } from "./graph";
import { publishBody } from "./publish";

/** Limits checked again by the backend (work/domain/workflow.py). */
export const MAX_ABOUT = 80;
export const MAX_HINT = 60;
export const MAX_EXAMPLE = 100;

/** Node ids with every arrow pointing forward, like the backend's `topological` (picture order on a loop; ↩ 다시
 * arrows point back and don't count). */
export function nodeOrder(nodes: Pick<WorkflowNode, "id">[], all: WorkflowEdge[]): string[] {
  const edges = forward(all);
  const ids = nodes.map((n) => n.id);
  const before = new Map(ids.map((id) => [id, edges.filter((e) => e.target === id).length]));
  const ready = ids.filter((id) => before.get(id) === 0);
  const out: string[] = [];
  while (ready.length) {
    const at = ready.shift()!;
    out.push(at);
    for (const e of edges) {
      if (e.source !== at || !before.has(e.target)) continue;
      const left = before.get(e.target)! - 1;
      before.set(e.target, left);
      if (left === 0) ready.push(e.target);
    }
  }
  return out.length === ids.length ? out : ids;
}

/** The run's 결과물 node: the one fixed when it started, else (old runs, or a node that isn't there) the last one. */
export function runDeliverable(run: Pick<WorkflowRun, "nodes" | "edges" | "deliverable">): string | null {
  if (run.deliverable && run.nodes.some((n) => n.id === run.deliverable)) return run.deliverable;
  return nodeOrder(run.nodes, run.edges).at(-1) ?? null;
}

/** The node's latest task (a retried node has more than one): its result is what counts. */
export function latestTask(tasks: Task[], nodeId: string | null): Task | undefined {
  if (nodeId === null) return undefined;
  return tasks.filter((t) => t.node_id === nodeId).at(-1);
}

/** The 결과물 text of a run (agent output: plain text only), or null when there is none yet. */
export function deliverableText(run: Pick<WorkflowRun, "nodes" | "edges" | "deliverable">, tasks: Task[]): string | null {
  const result = latestTask(tasks, runDeliverable(run))?.result;
  return result && result.trim() ? result : null;
}

/** How a step is going, in a few words (🙋 an approval wins over "하는 중"). */
export const STEP_STATE: Record<NodeState | "asking", { label: string; cls: string }> = {
  pending: { label: "⏳ 기다리는 중", cls: "text-ink-soft" },
  running: { label: "🏃 하는 중", cls: "text-[#2f7fc1]" },
  waiting: { label: "✋ 확인 기다림", cls: "text-[#d0603a]" },
  done: { label: "✅ 끝", cls: "text-[#2f9461]" },
  failed: { label: "😵 멈춤", cls: "text-[#d14b4b]" },
  skipped: { label: "⏭️ 안 함", cls: "text-ink-soft" },
  choosing: { label: "🤔 길을 고르는 중…", cls: "text-[#6b4fd8]" },
  pick: { label: "🙋 길을 골라 주세요", cls: "text-[#d0603a]" },
  passed: { label: "➖ 안 감", cls: "text-ink-soft" },
  asking: { label: "🙋 승인 기다림", cls: "text-[#b58300]" },
};

export interface StepRow {
  /** 1, 2, 3… */
  n: number;
  nodeId: string;
  employeeId: number | null;
  state: NodeState | "asking";
  /** This step's result is the 결과물. */
  deliverable: boolean;
}

/** The run as an ordered list of steps (arrow order). `asking`: nodes whose employee waits for a 🙋 approval. */
export function stepRows(run: WorkflowRun, asking: Set<string> = new Set()): StepRow[] {
  const result = runDeliverable(run);
  const byId = new Map(run.nodes.map((n) => [n.id, n]));
  return nodeOrder(run.nodes, run.edges).map((id, i) => {
    const state = run.states[id] ?? "pending";
    return {
      n: i + 1,
      nodeId: id,
      employeeId: byId.get(id)?.employee_id ?? null,
      state: asking.has(id) && state === "running" ? "asking" : state,
      deliverable: id === result,
    };
  });
}

/** What the editor sends: guides only for blanks it has, a 결과물 node that is still there (else the last), and the 📤
 * target only while its blank is still in the orders. */
export function recipeBody(d: WorkflowDraft): WorkflowDraft {
  // 🔑 every step says its grants (none: an empty list), so what is sent is what the editor shows
  const nodes = d.nodes.map((n) => ({ ...n, grants: n.grants ?? [] }));
  const body: WorkflowDraft = { ...d, title: d.title.trim(), nodes, edges: d.edges.map(fullEdge) };
  if (d.about !== undefined) body.about = d.about.trim();
  if (d.fields !== undefined) {
    const blanks = blanksOf(d);
    body.fields = Object.fromEntries(
      Object.entries(d.fields)
        .filter(([k]) => blanks.includes(k))
        .map(([k, v]) => [k, { hint: v.hint.trim(), example: v.example.trim(), long: v.long === true }]),
    );
  }
  if (d.deliverable !== undefined) body.deliverable = d.nodes.some((n) => n.id === d.deliverable) ? d.deliverable : null;
  if (d.result_format !== undefined) body.result_format = formatOf(d.result_format);
  delete body.publish_stage;
  delete body.publish_to;
  return { ...body, ...publishBody(d, blanksOf(d)) };
}

/** A blank's guide (empty strings when none). */
export function guideOf(fields: Record<string, FieldGuide> | undefined, blank: string): FieldGuide {
  return own(fields, blank) ?? { hint: "", example: "" };
}

/** What a blank takes: a long one more. */
export function valueLimit(fields: Record<string, FieldGuide> | undefined, blank: string): number {
  return guideOf(fields, blank).long ? MAX_LONG_VALUE : MAX_BLANK_VALUE;
}

/** Characters as the server counts them (an emoji is one, not two). */
export function valueLength(v: string | undefined): number {
  return Array.from((v ?? "").trim()).length;
}

/** 📄 the one 긴 칸 turned on for this blank (any other goes off) or off. */
export function withLong(fields: Record<string, FieldGuide> | undefined, blank: string, on: boolean): Record<string, FieldGuide> {
  const rest = Object.entries(fields ?? {}).map(([k, v]) => [k, on && v.long ? { ...v, long: false } : v] as const);
  return { ...Object.fromEntries(rest), [blank]: { ...guideOf(fields, blank), long: on } };
}

/** A filled-in value on one line, cut short (a 긴 칸 can be pages long). */
export function shortValue(v: string): string {
  const line = v.replace(/\s+/g, " ").trim();
  const chars = Array.from(line);
  return chars.length > 80 ? `${chars.slice(0, 80).join("")}…` : line;
}

/** The label of a blank in the ▶ 돌리기 form: its hint, else its name. */
export function fieldLabel(fields: Record<string, FieldGuide> | undefined, blank: string): string {
  return guideOf(fields, blank).hint.trim() || blank;
}

export const RATINGS: { key: RunRating; emoji: string; label: string }[] = [
  { key: "used", emoji: "👍", label: "그대로 썼어요" },
  { key: "edited", emoji: "✏️", label: "고쳐서 썼어요" },
  { key: "unused", emoji: "👎", label: "못 썼어요" },
];

export function ratingEmoji(r: RunRating | null | undefined): string {
  return RATINGS.find((x) => x.key === r)?.emoji ?? "";
}

/** Clicking the chosen rating again takes it back. */
export function nextRating(current: RunRating | null | undefined, clicked: RunRating): RunRating | null {
  return current === clicked ? null : clicked;
}

/** The recipe's latest run among `runs` (newest first, as the office lists them). */
export function lastRunOf(runs: WorkflowRun[], w: Pick<Workflow, "id">): WorkflowRun | null {
  return runs.find((r) => r.workflow_id === w.id) ?? null;
}
