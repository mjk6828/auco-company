import { json, req } from "@/shared/api";
import type {
  AiWorkflowDraft,
  EditedResult,
  GivenAnswer,
  RecipeQuestions,
  GrantKind,
  Publication,
  PublishPreview,
  PublishRecord,
  Readiness,
  RecipeNow,
  ResultPage,
  RunDetail,
  RunLook,
  RunRating,
  Schedule,
  ScheduleDraft,
  Workflow,
  WorkflowDraft,
  WorkflowRun,
} from "./types";

export const workflowApi = {
  list: (officeId: number) => req<Workflow[]>(`/api/offices/${officeId}/workflows`),
  /** ✨ 말로 짜기: a new recipe from one line. Aborting the signal stops the claude run on the server too. Nothing is saved. */
  draft: (officeId: number, goal: string, signal?: AbortSignal, answers: GivenAnswer[] = [], longMaterial = false) =>
    req<AiWorkflowDraft>(`/api/offices/${officeId}/workflows/draft`, {
      method: "POST",
      body: json(answers.length ? { goal, answers, long_material: longMaterial } : { goal }),
      signal,
    }),
  /** 🙋 at most three questions worth asking before ✨ drafts this goal. */
  questions: (officeId: number, goal: string, signal?: AbortSignal) =>
    req<RecipeQuestions>(`/api/offices/${officeId}/workflows/draft/questions`, { method: "POST", body: json({ goal }), signal }),
  /** 💬 말로 고치기: the editor's recipe changed as asked (same endpoint, same stopping). Nothing is saved. With
   * `from` (a finished run of that saved recipe) the AI also reads that run's results and rating (else 400). */
  revise: (officeId: number, ask: string, current: RecipeNow, signal?: AbortSignal, from?: RunLook) =>
    req<AiWorkflowDraft>(`/api/offices/${officeId}/workflows/draft`, {
      method: "POST",
      body: json(from ? { ask, current, workflow_id: from.workflowId, run_id: from.runId } : { ask, current }),
      signal,
    }),
  create: (officeId: number, draft: WorkflowDraft) =>
    req<Workflow>(`/api/offices/${officeId}/workflows`, { method: "POST", body: json(draft) }),
  /** 💾 저장: refused (409) if it changed since `version`. */
  update: (id: number, version: number, draft: WorkflowDraft) =>
    req<Workflow>(`/api/workflows/${id}`, { method: "PUT", body: json({ ...draft, version }) }),
  remove: (id: number) => req<void>(`/api/workflows/${id}`, { method: "DELETE" }),
  /** ▶ 실행: the first nodes are queued right away. */
  start: (id: number, inputs: Record<string, string>, autoPick?: boolean) =>
    req<WorkflowRun>(`/api/workflows/${id}/runs`, {
      method: "POST",
      // ⭐ / 🙋 for this run only; left out: as the recipe says
      body: json(autoPick === undefined ? { inputs } : { inputs, auto_pick: autoPick }),
    }),
  runs: (officeId: number) => req<WorkflowRun[]>(`/api/offices/${officeId}/runs`),
  /** 🎁 결과물 보관함: finished results by title, newest first, a page at a time. */
  results: (officeId: number, q: string, before?: number) => {
    const params = new URLSearchParams({ ...(q && { q }), ...(before && { before: String(before) }) });
    return req<ResultPage>(`/api/offices/${officeId}/results?${params}`);
  },
  run: (id: number) => req<RunDetail>(`/api/runs/${id}`),
  /** ▶ 넘기기 (after the owner looked at a ✋ node's result). */
  handOff: (runId: number, nodeId: string) =>
    req<WorkflowRun>(`/api/runs/${runId}/nodes/${encodeURIComponent(nodeId)}/hand-off`, { method: "POST" }),
  /** 🙋 the owner's pick, then on: a candidate (1-based) of the report it was shown from, or their own words. */
  handOffPick: (runId: number, nodeId: string, pick: { choice: number; task_id: number } | { text: string }) =>
    req<WorkflowRun>(`/api/runs/${runId}/nodes/${encodeURIComponent(nodeId)}/hand-off`, { method: "POST", body: json(pick) }),
  /** 🙋 다른 후보로 또 하기: a new run from another pick of a finished one. Refused (409) while the recipe works. */
  pickAgain: (runId: number, nodeId: string, pick: { choice: number; task_id: number } | { text: string }) =>
    req<WorkflowRun>(`/api/runs/${runId}/nodes/${encodeURIComponent(nodeId)}/pick-again`, { method: "POST", body: json(pick) }),
  /** 🔀 직접 고르기: the path of a 갈림길 step waiting for the owner (`target` null: "다시 하지 않고 넘어가기", only when
   * it can go on). Refused (409) when it isn't waiting for a pick, 400 for a path it can't take. */
  pickPath: (runId: number, nodeId: string, pick: { source: string; target: string | null }) =>
    req<WorkflowRun>(`/api/runs/${runId}/paths/${encodeURIComponent(nodeId)}`, { method: "POST", body: json(pick) }),
  /** 📋 👍 / ✏️ / 👎 on a finished run's 결과물 (null: take it back). Refused (409) unless the run is done. */
  rate: (runId: number, rating: RunRating | null) =>
    req<WorkflowRun>(`/api/runs/${runId}/rating`, { method: "PUT", body: json({ rating }) }),
  /** ✏️ the owner's version of a finished run's 결과물 (`text` null: back to the original). `base`: the `edited_at` it
   * was written over (null: the original). Refused (409) when another window changed it since. */
  editResult: (runId: number, text: string | null, base: string | null) =>
    req<{ edited: EditedResult | null }>(`/api/runs/${runId}/edit`, { method: "PUT", body: json({ text, base }) }),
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
  /** 📤 where 올리기 would go and the default title and body (nothing is sent). */
  publishPreview: (runId: number) => req<PublishPreview>(`/api/runs/${runId}/publish`),
  /** 📤 올리기 the title and body the owner looked at. A failed try is recorded too, and comes back as an error. */
  publish: (runId: number, title: string, body: string) =>
    req<Publication>(`/api/runs/${runId}/publish`, { method: "POST", body: json({ title, body }) }),
  /** 📤 the recipe's latest publishing record and the 🤖 suggestion. */
  publications: (workflowId: number) => req<PublishRecord>(`/api/workflows/${workflowId}/publications`),
  /** 🤖 on (only after the app suggested it, else 409) / off (back to 확인 후 올리기). */
  autoPublish: (workflowId: number, on: boolean) =>
    req<Workflow>(`/api/workflows/${workflowId}/auto-publish`, { method: "PUT", body: json({ on }) }),
  /** 🔑 the bundles the app defines (fixed while the backend runs). */
  grantKinds: () => req<GrantKind[]>(`/api/grant-kinds`),
  /** 🧪 where its recent runs asked, step by step, and whether that is covered now. */
  readiness: (workflowId: number) => req<Readiness>(`/api/workflows/${workflowId}/readiness`),
};
