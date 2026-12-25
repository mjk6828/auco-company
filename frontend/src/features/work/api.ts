import { json, req } from "@/shared/api";
import type { Approval, MorningResult, Task, TaskEvent } from "./types";

export const workApi = {
  tasks: (employeeId: number) => req<Task[]>(`/api/employees/${employeeId}/tasks`),
  assign: (employeeId: number, prompt: string, fresh_session = false) =>
    req<Task>(`/api/employees/${employeeId}/tasks`, { method: "POST", body: json({ prompt, fresh_session }) }),
  runRoutine: (employeeId: number) => req<Task>(`/api/employees/${employeeId}/routine`, { method: "POST" }),
  startOfficeRoutines: (officeId: number) => req<MorningResult>(`/api/offices/${officeId}/routine`, { method: "POST" }),
  reports: (officeId: number, limit = 30) => req<Task[]>(`/api/offices/${officeId}/reports?limit=${limit}`),
  events: (taskId: number) => req<TaskEvent[]>(`/api/tasks/${taskId}/events`),
  cancel: (taskId: number) => req<{ ok: boolean }>(`/api/tasks/${taskId}/cancel`, { method: "POST" }),
  approvals: (officeId: number) => req<Approval[]>(`/api/offices/${officeId}/approvals`),
  decide: (approvalId: number, allow: boolean, remember = false) =>
    req<Approval>(`/api/approvals/${approvalId}/decision`, { method: "POST", body: json({ allow, remember }) }),
  /** 🔑 allow, and remember it on the recipe step the request came from (only that step of that recipe).
   * `grant`: what the button said; the server refuses if it no longer fits. */
  allowOnStep: (approvalId: number, grant: string) =>
    req<Approval>(`/api/approvals/${approvalId}/decision`, { method: "POST", body: json({ allow: true, remember_step: true, grant }) }),
  /** 🔑 the same for every step of that recipe (only what `offer.all` says may be). */
  allowOnAllSteps: (approvalId: number, grant: string) =>
    req<Approval>(`/api/approvals/${approvalId}/decision`, { method: "POST", body: json({ allow: true, remember_all: true, grant }) }),
};
