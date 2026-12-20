import type { WorkflowEdge, WorkflowNode } from "../types";

/** 🔀 limits checked again by the backend (work/domain/workflow.py, workflow_run.py). */
export const MAX_WHEN = 60;
export const MAX_PATHS = 4;
export const MAX_CONDITIONS = 8;
export const MAX_ROUNDS = 2;

type Edges = readonly WorkflowEdge[];

/** "a>b": names an arrow (a run's ↩ counts use the same key). */
export function edgeKey(e: Pick<WorkflowEdge, "source" | "target">): string {
  return `${e.source}>${e.target}`;
}

export function sameEdge(e: Pick<WorkflowEdge, "source" | "target">, source: string, target: string): boolean {
  return e.source === source && e.target === target;
}

/** The condition as it is saved: one line, spaces squeezed ("" on 그 밖에). */
export function whenOf(e: Pick<WorkflowEdge, "when" | "otherwise">): string {
  if (e.otherwise) return "";
  // like the server: invisible characters (zero-width, bidi) don't count, ZWJ (emoji) stays
  const seen = (e.when ?? "").replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === "\u200d" ? c : " "));
  return seen.split(/\s+/).filter(Boolean).join(" ");
}

/** An arrow with a condition or 그 밖에 (a ↩ waiting for its condition is not one yet). */
export function isConditional(e: Pick<WorkflowEdge, "when" | "otherwise">): boolean {
  return whenOf(e) !== "" || !!e.otherwise;
}

/** Every key, as the backend takes and gives it. */
export function fullEdge(e: WorkflowEdge): Required<WorkflowEdge> {
  return { source: e.source, target: e.target, when: whenOf(e), otherwise: !!e.otherwise, again: !!e.again };
}

/** The arrows that point on: every one but ↩ 다시. */
export function forward<E extends WorkflowEdge>(edges: readonly E[]): E[] {
  return edges.filter((e) => !e.again);
}

/** A node's arrows out (its paths, if it is a 갈림길). */
export function pathsOf(edges: Edges, id: string): WorkflowEdge[] {
  return edges.filter((e) => e.source === id);
}

/** 🔀 a 갈림길 node: one of its arrows out has a condition. */
export function isBranchNode(edges: Edges, id: string): boolean {
  return edges.some((e) => e.source === id && isConditional(e));
}

/** Every node before this one along forward arrows (not itself): where a ↩ from it may go. */
export function ancestors(edges: Edges, id: string): Set<string> {
  const behind = forward(edges);
  const seen = new Set<string>();
  const todo = [id];
  while (todo.length) {
    const at = todo.pop()!;
    for (const e of behind) {
      if (e.target === at && !seen.has(e.source)) {
        seen.add(e.source);
        todo.push(e.source);
      }
    }
  }
  return seen;
}

/** The arrows out of `source` made consistent after a change: with no condition left, 그 밖에 is a plain arrow
 * again; with conditions and exactly one plain arrow (and no 그 밖에 yet), that one becomes 그 밖에 — the common
 * "검토 → ↩ 작가 if …, else → 다음" shape. */
export function tidyBranch(edges: Edges, source: string, editing?: string): WorkflowEdge[] {
  const out = edges.filter((e) => e.source === source);
  if (!out.some((e) => whenOf(e) !== "")) {
    return edges.map((e) => (e.source === source && e.otherwise ? { ...e, otherwise: false } : e));
  }
  // the arrow whose condition is being typed never turns into 그 밖에 under the owner's hands
  const plain = out.filter((e) => !e.again && !isConditional(e) && e.target !== editing);
  if (plain.length === 1 && !out.some((e) => e.otherwise)) {
    return edges.map((e) => (e === plain[0] ? { ...e, when: "", otherwise: true } : e));
  }
  return [...edges];
}

/** Change one arrow (and keep its source's paths consistent). */
export function patchEdge(
  edges: Edges,
  source: string,
  target: string,
  patch: Partial<WorkflowEdge>,
  editing?: string,
): WorkflowEdge[] {
  return tidyBranch(
    edges.map((e) => (sameEdge(e, source, target) ? { ...e, ...patch } : e)),
    source,
    editing,
  );
}

/** ✏️ the condition of an arrow (the owner's words, kept as typed; `whenOf` squeezes it when sending). */
export function setWhen(edges: Edges, source: string, target: string, when: string): WorkflowEdge[] {
  return patchEdge(edges, source, target, { when: when.slice(0, MAX_WHEN), otherwise: false }, target);
}

/** 그 밖에 on (the source's other 그 밖에 goes off: one per 갈림길) or off. */
export function setOtherwise(edges: Edges, source: string, target: string, on: boolean): WorkflowEdge[] {
  return edges.map((e) => {
    if (sameEdge(e, source, target)) return { ...e, otherwise: on, when: on ? "" : e.when };
    if (on && e.source === source && e.otherwise) return { ...e, otherwise: false };
    return e;
  });
}

export function dropEdge(edges: Edges, source: string, target: string): WorkflowEdge[] {
  return tidyBranch(
    edges.filter((e) => !sameEdge(e, source, target)),
    source,
  );
}

/** ↩ point an arrow at another step (its condition stays); nothing happens if that arrow is there already. */
export function retarget(edges: Edges, source: string, from: string, to: string): WorkflowEdge[] {
  if (from === to || edges.some((e) => sameEdge(e, source, to))) return [...edges];
  return edges.map((e) => (sameEdge(e, source, from) ? { ...e, target: to } : e));
}

/** A problem with one arrow (`edge`: its key) or with a whole 갈림길 (`edge` null). */
interface Problem {
  edge: string | null;
  message: string;
}

function checks(edges: Edges): Problem[] {
  const out: Problem[] = [];
  for (const e of edges) {
    if (whenOf(e).length > MAX_WHEN) out.push({ edge: edgeKey(e), message: `화살표 조건은 ${MAX_WHEN}자까지 적을 수 있어요.` });
  }
  if (edges.filter(isConditional).length > MAX_CONDITIONS) {
    out.push({ edge: null, message: `조건이 있는 화살표는 ${MAX_CONDITIONS}개까지 그릴 수 있어요.` });
  }
  for (const e of edges) {
    if (!e.again) continue;
    if (e.otherwise || !whenOf(e)) out.push({ edge: edgeKey(e), message: "↩ 다시 화살표에는 조건을 적어 주세요." });
    else if (!ancestors(edges, e.source).has(e.target)) {
      out.push({ edge: edgeKey(e), message: "↩ 다시 화살표는 앞 단계로만 그릴 수 있어요." });
    }
  }
  const branches = [...new Set(edges.filter(isConditional).map((e) => e.source))];
  for (const source of branches) {
    const paths = pathsOf(edges, source);
    for (const e of paths) {
      if (!isConditional(e) && !e.again) {
        out.push({
          edge: edgeKey(e),
          message: "갈림길 단계에서 나가는 화살표에는 모두 조건을 적거나 하나만 '그 밖에'로 해 주세요.",
        });
      }
    }
    if (paths.filter((e) => e.otherwise).length > 1) {
      out.push({ edge: null, message: "'그 밖에' 화살표는 갈림길마다 하나만 그릴 수 있어요." });
    }
    if (paths.length > MAX_PATHS) out.push({ edge: null, message: `갈림길 하나에서 나가는 길은 ${MAX_PATHS}개까지예요.` });
  }
  return out;
}

/** 🔀 why saving would be refused (the backend's `check_conditions`, same words), each message once. */
export function branchProblems(d: { edges: Edges }): string[] {
  return [...new Set(checks(d.edges).map((p) => p.message))];
}

/** 🔀 the same problems by arrow ("a>b" → messages): the canvas marks those arrows. */
export function edgeProblems(d: { edges: Edges }): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const p of checks(d.edges)) {
    if (p.edge === null) continue;
    const list = (out[p.edge] ??= []);
    if (!list.includes(p.message)) list.push(p.message);
  }
  return out;
}

/** 🎁 Can the 결과물 step end up 안 감? True when some way of picking at the 갈림길 never reaches it (every
 * 갈림길 takes exactly one of its forward paths in the end; ↩ only repeats). Few enough to try every way. */
export function mayBeSkipped(nodes: Pick<WorkflowNode, "id">[], edges: Edges, id: string | null): boolean {
  if (id === null || !nodes.some((n) => n.id === id)) return false;
  const ahead = forward(edges);
  const choices = [...new Set(ahead.filter(isConditional).map((e) => e.source))].map((s) =>
    ahead.filter((e) => e.source === s && isConditional(e)),
  );
  const ways = choices.reduce((n, c) => n * c.length, 1);
  if (ways > 4096) return false; // refused when saved anyway (too many conditions)
  for (let w = 0; w < ways; w++) {
    const taken = new Set<WorkflowEdge>();
    let rest = w;
    for (const c of choices) {
      taken.add(c[rest % c.length]);
      rest = Math.floor(rest / c.length);
    }
    const reached = new Set(nodes.filter((n) => !ahead.some((e) => e.target === n.id)).map((n) => n.id));
    for (let grew = true; grew; ) {
      grew = false;
      for (const e of ahead) {
        if (reached.has(e.target) || !reached.has(e.source)) continue;
        if (isConditional(e) && !taken.has(e)) continue;
        reached.add(e.target);
        grew = true;
      }
    }
    if (!reached.has(id)) return true;
  }
  return false;
}

/** The backend then shows the last step that was done instead (`WorkflowRun.result_node`). */
export const SKIPPABLE_RESULT =
  "결과물 단계가 갈림길 뒤에 있어서 안 갈 수도 있어요. 그러면 마지막으로 끝난 단계의 결과가 결과물이 돼요.";
