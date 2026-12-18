import { json, req } from "@/shared/api";
import type { Task, TaskEvent } from "./types";

export const workApi = {
  tasks: (employeeId: number) => req<Task[]>(`/api/employees/${employeeId}/tasks`),
  assign: (employeeId: number, prompt: string, fresh_session = false) =>
    req<Task>(`/api/employees/${employeeId}/tasks`, { method: "POST", body: json({ prompt, fresh_session }) }),
  events: (taskId: number) => req<TaskEvent[]>(`/api/tasks/${taskId}/events`),
  cancel: (taskId: number) => req<{ ok: boolean }>(`/api/tasks/${taskId}/cancel`, { method: "POST" }),
};
