import type { Task } from "../types";

/** The routine task still waiting or in progress, if any (the backend refuses a second one). */
export const activeRoutine = (tasks: Task[]): Task | undefined =>
  tasks.find((t) => t.kind === "routine" && (t.status === "queued" || t.status === "running"));
