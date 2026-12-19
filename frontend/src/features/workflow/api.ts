import { json, req } from "@/shared/api";
import type { AiWorkflowDraft, RunDetail, RunRating, Schedule, ScheduleDraft, Workflow, WorkflowDraft, WorkflowRun } from "./types";

export const workflowApi = {
  list: (officeId: number) => req<Workflow[]>(`/api/offices/${officeId}/workflows`),
  /** ✨ AI로 그리기. Aborting the signal stops the claude run on the server too. Nothing is saved. */
  draft: (officeId: number, goal: string, signal?: AbortSignal) =>
    req<AiWorkflowDraft>(`/api/offices/${officeId}/workflows/draft`, { method: "POST", body: json({ goal }), signal }),
  create: (officeId: number, draft: WorkflowDraft) =>
    req<Workflow>(`/api/offices/${officeId}/workflows`, { method: "POST", body: json(draft) }),
  /** 💾 저장: refused (409) if it changed since `version`. */
  update: (id: number, version: number, draft: WorkflowDraft) =>
    req<Workflow>(`/api/workflows/${id}`, { method: "PUT", body: json({ ...draft, version }) }),
  remove: (id: number) => req<void>(`/api/workflows/${id}`, { method: "DELETE" }),
  /** ▶ 실행: the first nodes are queued right away. */
  start: (id: number, inputs: Record<string, string>) =>
    req<WorkflowRun>(`/api/workflows/${id}/runs`, { method: "POST", body: json({ inputs }) }),
  runs: (officeId: number) => req<WorkflowRun[]>(`/api/offices/${officeId}/runs`),
  run: (id: number) => req<RunDetail>(`/api/runs/${id}`),
  /** ▶ 넘기기 (after the owner looked at a ✋ node's result). */
  handOff: (runId: number, nodeId: string) =>
    req<WorkflowRun>(`/api/runs/${runId}/nodes/${encodeURIComponent(nodeId)}/hand-off`, { method: "POST" }),
  /** 📋 👍 / ✏️ / 👎 on a finished run's 결과물 (null: take it back). Refused (409) unless the run is done. */
  rate: (runId: number, rating: RunRating | null) =>
    req<WorkflowRun>(`/api/runs/${runId}/rating`, { method: "PUT", body: json({ rating }) }),
  /** 🔁 실패한 곳부터 다시. */
  retry: (runId: number) => req<WorkflowRun>(`/api/runs/${runId}/retry`, { method: "POST" }),
  /** ■ 그만하기. */
  cancel: (runId: number) => req<WorkflowRun>(`/api/runs/${runId}/cancel`, { method: "POST" }),
  /** ⏰ every schedule of the office. */
  schedules: (officeId: number) => req<Schedule[]>(`/api/offices/${officeId}/schedules`),
  addSchedule: (workflowId: number, draft: ScheduleDraft) =>
    req<Schedule>(`/api/workflows/${workflowId}/schedules`, { method: "POST", body: json(draft) }),
  /** Refused (409) if it changed since `version`. */
  updateSchedule: (id: number, version: number, draft: ScheduleDraft) =>
    req<Schedule>(`/api/schedules/${id}`, { method: "PUT", body: json({ ...draft, version }) }),
  removeSchedule: (id: number) => req<void>(`/api/schedules/${id}`, { method: "DELETE" }),
};
