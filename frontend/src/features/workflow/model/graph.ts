import type { Workflow, WorkflowDraft, WorkflowEdge, WorkflowNode } from "../types";
import { MAX_CONDITIONS, ancestors, branchProblems, dropEdge, forward, isConditional, tidyBranch } from "./branch";
import { formatOf } from "./exportResult";

/** Limits checked again by the backend (work/domain/workflow.py). */
export const MAX_NODES = 8;
export const MAX_EDGES = 16;
export const MAX_PROMPT = 4000;
export const MAX_TITLE = 40;
export const MAX_BLANKS = 5;
export const MAX_BLANK_VALUE = 1000;
/** 📄 긴 칸: a pasted text (a briefing, notes), given to the employee as a separate data block. */
export const MAX_LONG_VALUE = 8000;
export const MAX_POSITION = 4000;

/** Same as the backend's `\{([\w ]{1,20})\}`. */
const BLANK = /\{([\p{L}\p{N}_ ]{1,20})\}/gu;

/** A record's own value: a blank may be named like something every object has (`{constructor}`). */
export function own<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Characters as the server counts them (an emoji is one, not two). */
const lengthOf = (s: string) => Array.from(s).length;

export function emptyDraft(): WorkflowDraft {
  return { title: "", nodes: [], edges: [] };
}

export function draftOf(w: Workflow): WorkflowDraft {
  return {
    title: w.title,
    nodes: w.nodes,
    edges: w.edges,
    about: w.about ?? "",
    fields: w.fields ?? {},
    deliverable: w.deliverable ?? null,
    publish_stage: w.publish_stage ?? "ready",
    publish_to: w.publish_to ?? null,
    result_format: formatOf(w.result_format),
  };
}

function clamp(v: number): number {
  return Math.max(0, Math.min(MAX_POSITION, Math.round(v)));
}

export function nextNodeId(nodes: WorkflowNode[]): string {
  const used = nodes.map((n) => Number(/^n(\d+)$/.exec(n.id)?.[1] ?? 0));
  return `n${Math.max(0, ...used) + 1}`;
}

export function addNode(d: WorkflowDraft, employeeId: number | null, x: number, y: number): WorkflowDraft {
  if (d.nodes.length >= MAX_NODES) return d;
  const node: WorkflowNode = { id: nextNodeId(d.nodes), employee_id: employeeId, prompt: "", confirm: false, x: clamp(x), y: clamp(y) };
  return { ...d, nodes: [...d.nodes, node] };
}

export function removeNode(d: WorkflowDraft, id: string): WorkflowDraft {
  const touched = new Set(d.edges.filter((e) => e.target === id).map((e) => e.source));
  let edges = d.edges.filter((e) => e.source !== id && e.target !== id);
  for (const s of touched) edges = tidyBranch(edges, s);
  return {
    ...d,
    deliverable: d.deliverable === id ? null : d.deliverable, // its id may be given to a new node later
    nodes: d.nodes.filter((n) => n.id !== id),
    edges,
  };
}

export function moveNode(d: WorkflowDraft, id: string, x: number, y: number): WorkflowDraft {
  return { ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, x: clamp(x), y: clamp(y) } : n)) };
}

export function setNode(d: WorkflowDraft, id: string, patch: Partial<Omit<WorkflowNode, "id">>): WorkflowDraft {
  return { ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) };
}

/** The nodes right before this one (↩ 다시 arrows are not "before"). */
export function parentsOf(edges: WorkflowEdge[], id: string): string[] {
  return forward(edges).filter((e) => e.target === id).map((e) => e.source);
}

/** The nodes this one hands on to (not its ↩ 다시 arrows). */
export function childrenOf(edges: WorkflowEdge[], id: string): string[] {
  return forward(edges).filter((e) => e.source === id).map((e) => e.target);
}

/** Can `from` be reached from `start` along the forward arrows? */
function reaches(edges: WorkflowEdge[], start: string, from: string): boolean {
  const seen = new Set([start]);
  const todo = [start];
  while (todo.length) {
    const at = todo.pop()!;
    if (at === from) return true;
    for (const next of childrenOf(edges, at)) {
      if (!seen.has(next)) {
        seen.add(next);
        todo.push(next);
      }
    }
  }
  return false;
}

/** Why `source → target` can't be drawn (null: it can). */
export function cannotConnect(d: WorkflowDraft, source: string, target: string): string | null {
  if (source === target) return "자기 자신으로는 이을 수 없어요.";
  if (!d.nodes.some((n) => n.id === source) || !d.nodes.some((n) => n.id === target)) return "없는 노드예요.";
  if (d.edges.some((e) => e.source === source && e.target === target)) return "이미 이어져 있어요.";
  if (d.edges.length >= MAX_EDGES) return `화살표는 ${MAX_EDGES}개까지예요.`;
  if (reaches(d.edges, target, source)) return "앞 단계로 돌아가는 화살표는 조건을 단 ↩ 다시로만 그릴 수 있어요.";
  return null;
}

/** A forward arrow (on a 갈림길 it may become 그 밖에: see `tidyBranch`). */
export function connect(d: WorkflowDraft, source: string, target: string): WorkflowDraft {
  return cannotConnect(d, source, target) ? d : { ...d, edges: tidyBranch([...d.edges, { source, target }], source) };
}

/** Why a ↩ 다시 arrow `source → target` can't be drawn (null: it can: `target` is a step before `source`). */
export function cannotGoBack(d: WorkflowDraft, source: string, target: string): string | null {
  if (!ancestors(d.edges, source).has(target)) return "↩ 다시는 앞 단계로만 그릴 수 있어요.";
  if (d.edges.some((e) => e.source === source && e.target === target)) return "이미 이어져 있어요.";
  if (d.edges.length >= MAX_EDGES) return `화살표는 ${MAX_EDGES}개까지예요.`;
  if (d.edges.filter(isConditional).length >= MAX_CONDITIONS) return `조건이 있는 화살표는 ${MAX_CONDITIONS}개까지예요.`;
  return null;
}

/** ↩ 다시 back to an earlier step, waiting for its condition: saving is refused until the owner writes one. */
export function connectBack(d: WorkflowDraft, source: string, target: string, when = ""): WorkflowDraft {
  if (cannotGoBack(d, source, target)) return d;
  return { ...d, edges: tidyBranch([...d.edges, { source, target, when, otherwise: false, again: true }], source) };
}

export function disconnect(d: WorkflowDraft, source: string, target: string): WorkflowDraft {
  return { ...d, edges: dropEdge(d.edges, source, target) };
}

/** Node ids that are not joined (either way along arrows) to the biggest group: they would never be reached. */
export function looseNodes(d: WorkflowDraft): Set<string> {
  if (d.nodes.length <= 1) return new Set();
  const groups: string[][] = [];
  const seen = new Set<string>();
  for (const n of d.nodes) {
    if (seen.has(n.id)) continue;
    const group: string[] = [];
    const todo = [n.id];
    seen.add(n.id);
    while (todo.length) {
      const at = todo.pop()!;
      group.push(at);
      for (const e of forward(d.edges)) {
        const other = e.source === at ? e.target : e.target === at ? e.source : null;
        if (other && !seen.has(other)) {
          seen.add(other);
          todo.push(other);
        }
      }
    }
    groups.push(group);
  }
  const biggest = groups.reduce((a, b) => (b.length > a.length ? b : a));
  return new Set(d.nodes.map((n) => n.id).filter((id) => !biggest.includes(id)));
}

/** `{주제}` → "주제", in order, each once. */
export function blanksIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(BLANK)) {
    const name = m[1].trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

export function blanksOf(d: WorkflowDraft): string[] {
  const out: string[] = [];
  for (const n of d.nodes) for (const b of blanksIn(n.prompt)) if (!out.includes(b)) out.push(b);
  return out;
}

export interface Problems {
  /** Stop saving. */
  save: string[];
  /** Stop running (saving is fine). */
  run: string[];
  /** Per node, shown on the canvas. */
  nodes: Record<string, string[]>;
}

/** What is wrong with the picture. `memberIds`: who works in this office now. */
export function problems(d: WorkflowDraft, memberIds: number[]): Problems {
  const save: string[] = [];
  if (!d.title.trim()) save.push("레시피 이름을 적어 주세요.");
  if (lengthOf(d.title.trim()) > MAX_TITLE) save.push(`이름은 ${MAX_TITLE}자까지예요.`);
  if (d.nodes.length === 0) save.push("＋ 단계 넣기로 첫 단계를 만들어 주세요.");
  if (blanksOf(d).length > MAX_BLANKS) save.push(`빈칸({이름})은 ${MAX_BLANKS}개까지예요.`);
  if (d.nodes.some((n) => lengthOf(n.prompt) > MAX_PROMPT)) save.push(`노드의 할 일은 ${MAX_PROMPT}자까지예요.`);
  save.push(...branchProblems(d));
  const loose = looseNodes(d);
  const nodes: Record<string, string[]> = {};
  for (const n of d.nodes) {
    const list: string[] = [];
    if (n.employee_id === null || !memberIds.includes(n.employee_id)) list.push("직원을 골라 주세요.");
    if (!n.prompt.trim()) list.push("할 일을 적어 주세요.");
    if (loose.has(n.id)) list.push("화살표로 이어 주세요.");
    if (list.length) nodes[n.id] = list;
  }
  const run = [...new Set(Object.values(nodes).flat())];
  return { save, run, nodes };
}

// ---------- lists kept live ----------

export function upsertById<T extends { id: number }>(list: T[], item: T, newestFirst = false): T[] {
  const rest = list.filter((x) => x.id !== item.id);
  const out = [...rest, item];
  return out.sort((a, b) => (newestFirst ? b.id - a.id : a.id - b.id));
}

/** A fresh GET with the live updates that arrived while it loaded applied on top (an older `version` loses). */
export function mergeSnapshot<T extends { id: number; version: number }>(snapshot: T[], live: T[], newestFirst = false): T[] {
  return live.reduce((list, item) => {
    const had = list.find((x) => x.id === item.id);
    return had && had.version > item.version ? list : upsertById(list, item, newestFirst);
  }, [...snapshot].sort((a, b) => (newestFirst ? b.id - a.id : a.id - b.id)));
}
