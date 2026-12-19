import type { Task } from "@/features/work";
import type { RunStatus, WorkflowRun } from "../types";
import { parentsOf } from "./graph";

export const RUN_STATUS: Record<RunStatus, { label: string; cls: string }> = {
  running: { label: "🏃 흐르는 중", cls: "bg-[#e3f1ff] text-[#2f7fc1]" },
  waiting: { label: "✋ 확인 기다림", cls: "bg-[#ffe9e0] text-[#d0603a]" },
  done: { label: "✅ 끝", cls: "bg-[#e5f7ec] text-[#2f9461]" },
  failed: { label: "😵 멈춤", cls: "bg-[#ffeaea] text-[#d14b4b]" },
  cancelled: { label: "🗂️ 그만함", cls: "bg-[#f0eef5] text-[#7a7690]" },
};

/** Waiting for the owner: a ✋ check, or a stopped run to retry or end. */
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
    done: states.filter((s) => s === "done").length,
    total: r.nodes.length,
    working,
    waiting: states.filter((s) => s === "waiting").length,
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
