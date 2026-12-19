import type { Task } from "@/features/work";
import type { Relay, RelayDraft, RelayStatus, RelayStep } from "../types";

/** Limits checked again by the backend (work/domain/relay.py). */
export const MIN_STEPS = 2;
export const MAX_STEPS = 5;
export const MAX_PROMPT = 4000;
export const MAX_TITLE = 80;

export const STATUS_LABEL: Record<RelayStatus, { label: string; cls: string }> = {
  running: { label: "🏃 달리는 중", cls: "bg-[#e3f1ff] text-[#2f7fc1]" },
  waiting: { label: "✋ 확인 기다림", cls: "bg-[#ffe9e0] text-[#d0603a]" },
  done: { label: "✅ 끝", cls: "bg-[#e5f7ec] text-[#2f9461]" },
  failed: { label: "😵 멈춤", cls: "bg-[#ffeaea] text-[#d14b4b]" },
  cancelled: { label: "🗂️ 그만함", cls: "bg-[#f0eef5] text-[#7a7690]" },
};

/** Waiting for the owner: hand off, or decide what to do with a stopped relay. */
export function needsOwner(r: Relay): boolean {
  return r.status === "waiting" || r.status === "failed";
}

export function isActive(r: Relay): boolean {
  return r.status === "running" || r.status === "waiting";
}

/** Keep the list in step with one live update (newest first). */
export function applyRelay(list: Relay[], relay: Relay): Relay[] {
  return [relay, ...list.filter((r) => r.id !== relay.id)].sort((a, b) => b.id - a.id);
}

/** The list after a fresh GET, with live updates that arrived while it loaded applied on top. */
export function mergeSnapshot(snapshot: Relay[], liveDuringLoad: Relay[]): Relay[] {
  return liveDuringLoad.reduce(applyRelay, [...snapshot].sort((a, b) => b.id - a.id));
}

// ---------- the form ----------

/** Two empty steps, the first two employees picked (if there are that many). */
export function emptyDraft(employeeIds: number[]): RelayDraft {
  return { title: "", confirm_each: false, steps: [0, 1].map((i) => ({ employee_id: employeeIds[i] ?? 0, prompt: "" })) };
}

/** 🔁 다시 달리기: the same steps (someone who left is not picked any more). */
export function draftFrom(relay: Relay, employeeIds: number[]): RelayDraft {
  return {
    title: relay.title,
    confirm_each: relay.confirm_each,
    steps: relay.steps.map((s) => ({ employee_id: employeeIds.includes(s.employee_id) ? s.employee_id : 0, prompt: s.prompt })),
  };
}

export function addStep(d: RelayDraft): RelayDraft {
  if (d.steps.length >= MAX_STEPS) return d;
  return { ...d, steps: [...d.steps, { employee_id: 0, prompt: "" }] };
}

export function removeStep(d: RelayDraft, i: number): RelayDraft {
  if (d.steps.length <= MIN_STEPS) return d;
  return { ...d, steps: d.steps.filter((_, j) => j !== i) };
}

/** Move step `i` up (-1) or down (+1); out of range does nothing. */
export function moveStep(d: RelayDraft, i: number, by: -1 | 1): RelayDraft {
  const j = i + by;
  if (j < 0 || j >= d.steps.length) return d;
  const steps = [...d.steps];
  [steps[i], steps[j]] = [steps[j], steps[i]];
  return { ...d, steps };
}

export function setStep(d: RelayDraft, i: number, patch: Partial<RelayStep>): RelayDraft {
  return { ...d, steps: d.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) };
}

/** Why it can't start yet (Korean), or null. */
export function draftProblem(d: RelayDraft, employeeIds: number[]): string | null {
  if (d.steps.length < MIN_STEPS || d.steps.length > MAX_STEPS) return `단계는 ${MIN_STEPS}~${MAX_STEPS}개로 정해 주세요.`;
  if (Array.from(d.title.trim()).length > MAX_TITLE) return `제목은 ${MAX_TITLE}자까지 적을 수 있어요.`;
  for (const [i, s] of d.steps.entries()) {
    if (!employeeIds.includes(s.employee_id)) return `${i + 1}단계 직원을 골라 주세요.`;
    if (!s.prompt.trim()) return `${i + 1}단계에 할 일을 적어 주세요.`;
    if (Array.from(s.prompt.trim()).length > MAX_PROMPT) return `${i + 1}단계 할 일은 ${MAX_PROMPT}자까지 적을 수 있어요.`;
  }
  return null;
}

// ---------- the run ----------

/** The newer of two snapshots of one relay (a live message and a fetched detail may arrive in any order). */
export function newer(a: Relay | undefined, b: Relay | undefined): Relay | undefined {
  if (!a || !b) return a ?? b;
  return b.updated_at > a.updated_at ? b : a;
}

/** 🔁 이 단계부터 다시 needs everyone from the current step on still in the office (the backend says the same). */
export function canRetry(relay: Relay, employeeIds: number[]): boolean {
  return relay.status === "failed" && relay.steps.slice(relay.at).every((s) => employeeIds.includes(s.employee_id));
}

/** Where one step stands, for the detail view. */
export type StepState = "todo" | "queued" | "running" | "done" | "failed" | "cancelled" | "skipped";

/** The latest task made for step `i` (a retried step has more than one). */
export function stepTask(tasks: Task[], relayId: number, i: number): Task | undefined {
  return tasks.filter((t) => t.relay_id === relayId && t.relay_step === i).at(-1);
}

export function stepState(relay: Relay, tasks: Task[], i: number): StepState {
  const task = stepTask(tasks, relay.id, i);
  // the relay just went (back) to this step and its new task is not loaded yet: not the old try's state
  if (relay.status === "running" && i === relay.at && task && task.status !== "queued" && task.status !== "running")
    return "queued";
  if (task) return task.status;
  return relay.status === "cancelled" ? "skipped" : "todo";
}

export const STEP_LABEL: Record<StepState, string> = {
  todo: "⏳ 차례 기다림",
  queued: "🕒 대기 중",
  running: "⌨️ 일하는 중",
  done: "✅ 끝",
  failed: "😵 실패",
  cancelled: "🚫 취소",
  skipped: "— 안 함",
};

/** The lead's final report of a relay (not a step: no relay_step), the latest if there are several. */
export function finalReport(tasks: Task[], relayId: number): Task | undefined {
  return tasks.filter((t) => t.relay_id === relayId && t.kind === "report").at(-1);
}
