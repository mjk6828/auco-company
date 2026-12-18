import type { Task } from "../types";

/** True while one of these tasks is a routine still waiting or in progress (the backend refuses a second one). */
export const hasActiveRoutine = (tasks: Task[]) =>
  tasks.some((t) => t.kind === "routine" && (t.status === "queued" || t.status === "running"));
