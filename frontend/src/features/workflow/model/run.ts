import type { Task } from "@/features/work";
import type { Choosing, PathChoice, RunStatus, WorkflowEdge, WorkflowRun } from "../types";
import { MAX_ROUNDS, edgeKey, whenOf } from "./branch";
import { parentsOf } from "./graph";
import { nodeOrder } from "./recipe";

export const RUN_STATUS: Record<RunStatus, { label: string; cls: string }> = {
  running: { label: "🏃 흐르는 중", cls: "bg-[#e3f1ff] text-[#2f7fc1]" },
  waiting: { label: "✋ 확인 기다림", cls: "bg-[#ffe9e0] text-[#d0603a]" },
  done: { label: "✅ 끝", cls: "bg-[#e5f7ec] text-[#2f9461]" },
  failed: { label: "😵 멈춤", cls: "bg-[#ffeaea] text-[#d14b4b]" },
  cancelled: { label: "🗂️ 그만함", cls: "bg-[#f0eef5] text-[#7a7690]" },
};

/** The status chip: a run waiting only for a 🔀 pick says so instead of ✋ 확인 기다림. */
export function statusLook(r: Pick<WorkflowRun, "status" | "states" | "choosing"> & { nodes?: WorkflowRun["nodes"] }): { label: string; cls: string } {
  const picking = (r.choosing ?? []).some((c) => c.by === "owner");
  if (r.status === "waiting" && picking && !Object.values(r.states).includes("waiting")) {
    return { label: "🙋 길 골라 주세요", cls: RUN_STATUS.waiting.cls };
  }
  if (r.status === "waiting" && !picking && (r.nodes ?? []).some((n) => n.choose && r.states[n.id] === "waiting")) {
    return { label: "🙋 골라 주세요", cls: RUN_STATUS.waiting.cls };
  }
  return RUN_STATUS[r.status];
}

/** Waiting for the owner: a ✋ check, a 🔀 path to pick, or a stopped run to retry or end. */
export function needsOwner(r: WorkflowRun): boolean {
  return r.status === "waiting" || r.status === "failed";
}

/** 🏃 flowing right now (a ✋-waiting run is in "확인이 필요한 실행" instead). */
export function isRunning(r: WorkflowRun): boolean {
  return r.status === "running";
}

/** How far a run got: finished nodes of all, who is working now (employee ids, each once), ✋ checks waiting. */
export function progressOf(r: WorkflowRun): { done: number; total: number; working: number[]; waiting: number } {
  const states = r.nodes.map((n) => r.states[n.id]);
  const working = [
    ...new Set(
      r.nodes
        .filter((n) => r.states[n.id] === "running")
        .map((n) => n.employee_id)
        .filter((id): id is number => id !== null),
    ),
  ];
  return {
    // 안 감 steps are over too: they never run
    done: states.filter((s) => s === "done" || s === "passed").length,
    total: r.nodes.length,
    working,
    waiting: states.filter((s) => s === "waiting" || s === "pick").length,
  };
}

export function isActive(r: WorkflowRun): boolean {
  return r.status === "running" || r.status === "waiting";
}

/** ■ 그만하기 is offered while it is not over yet. */
export function canCancel(r: WorkflowRun): boolean {
  return isActive(r) || r.status === "failed";
}

/** ▶ 넘기기 for a ✋ node: also while the run is stopped (a retry then goes on from there). */
export function canHandOff(r: WorkflowRun, nodeId: string): boolean {
  return r.states[nodeId] === "waiting" && r.status !== "done" && r.status !== "cancelled";
}

/** A node's tries, oldest first (a retried node has more than one); the last one is what counts. */
export function nodeTasks(tasks: Task[], nodeId: string): Task[] {
  return tasks.filter((t) => t.node_id === nodeId);
}

/** Nodes whose employee waits for the owner's 🙋 approval in this run (by the run's own node tasks). */
export function askingNodes(tasks: Task[], approvals: { task_id: number }[]): Set<string> {
  const asked = new Set(approvals.map((a) => a.task_id));
  return new Set(tasks.filter((t) => t.node_id !== null && asked.has(t.id)).map((t) => t.node_id as string));
}

/** The 👑 lead's final report of the run (not a node: no node_id), the latest if there are several. */
export function finalReport(tasks: Task[]): Task | undefined {
  return tasks.filter((t) => t.node_id === null && t.kind === "report").at(-1);
}

export function newer(a: WorkflowRun | null | undefined, b: WorkflowRun | null | undefined): WorkflowRun | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return b.version > a.version ? b : a;
}

/**
 * 🧩 Which nodes started since this run was last seen, and who brings them the 📄: a node before it that is
 * done (the last such one in the picture). `seen` keeps every run's node states. A run first heard of now is only
 * noted: it may have moved long before (a page opened late).
 */
export function runPasses(
  seen: Map<number, Record<string, string>>,
  run: WorkflowRun,
): { from: number; to: number }[] {
  const before = seen.get(run.id);
  seen.set(run.id, { ...run.states });
  if (!before || run.status === "cancelled") return [];
  const passes: { from: number; to: number }[] = [];
  for (const n of run.nodes) {
    if (run.states[n.id] !== "running" || before[n.id] === "running" || n.employee_id === null) continue;
    const giver = parentsOf(run.edges, n.id)
      .map((p) => run.nodes.find((x) => x.id === p))
      .filter((p) => p && run.states[p.id] === "done" && p.employee_id !== null)
      .pop();
    if (giver?.employee_id != null) passes.push({ from: giver.employee_id, to: n.employee_id });
  }
  return passes;
}

// ---------- 🔀 갈림길 ----------

/** Each step's name for the 🔀 lines: its employee's name, with its number when one employee has more steps. */
export function stepNames(run: Pick<WorkflowRun, "nodes" | "edges">, nameOf: (employeeId: number | null) => string): Map<string, string> {
  const order = nodeOrder(run.nodes, run.edges);
  const byId = new Map(run.nodes.map((n) => [n.id, n]));
  const names = order.map((id) => nameOf(byId.get(id)?.employee_id ?? null));
  return new Map(
    order.map((id, i) => [id, names.filter((x) => x === names[i]).length > 1 ? `${names[i]}(${i + 1}번째)` : names[i]]),
  );
}

/** 🙋 the steps whose path the owner must pick now. */
export function ownerPicks(run: Pick<WorkflowRun, "choosing">): Choosing[] {
  return (run.choosing ?? []).filter((c) => c.by === "owner");
}

/** 🙋 what the owner picked in this run, for the list of runs (agent output: text only). */
export function pickedNames(run: Pick<WorkflowRun, "picks">): string {
  return Object.values(run.picks ?? {})
    .map((p) => p.name)
    .join(" · ");
}

/** ↩ how many times this arrow was taken in the run. */
export function roundsOf(run: Pick<WorkflowRun, "rounds">, e: Pick<WorkflowEdge, "source" | "target">): number {
  return run.rounds?.[edgeKey(e)] ?? 0;
}

function condition(e: Pick<WorkflowEdge, "when" | "otherwise">): string {
  return e.otherwise ? "그 밖에" : `'${whenOf(e)}'`;
}

/** A path button: "'자료가 충분하면' → 토리", "그 밖에 → 토리", "↩ '고칠 점이 있으면' → 토리부터 다시 (1/2번 했어요)". */
export function pathLabel(e: WorkflowEdge, names: Map<string, string>, used = 0): string {
  const to = names.get(e.target) ?? "없는 단계";
  if (e.again) return `↩ ${condition(e)} → ${to}부터 다시 (${used}/${MAX_ROUNDS}번 했어요)`;
  return `${condition(e)} → ${to}`;
}

/** One 🔀 기록 line without the reason: "🔀 하나 → '고칠 점이 있으면' ↩ 토리 · 앱이 골랐어요". */
export function choiceLine(c: PathChoice, names: Map<string, string>): string {
  const from = names.get(c.source || c.node) ?? "없는 단계";
  const where =
    c.target === null
      ? "다시 하지 않고 넘어갔어요"
      : `${condition(c)} ${c.again ? "↩" : "→"} ${names.get(c.target) ?? "없는 단계"}`;
  return `🔀 ${from} → ${where} · ${c.by === "owner" ? "직접 골랐어요" : "앱이 골랐어요"}`;
}

/** The 🔀 picks made at this step, oldest first. */
export function choicesAt(run: Pick<WorkflowRun, "choices">, nodeId: string): PathChoice[] {
  return (run.choices ?? []).filter((c) => c.node === nodeId);
}
