export type TaskStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export interface Task {
  id: number;
  office_id: number;
  employee_id: number;
  prompt: string;
  status: TaskStatus;
  result: string | null;
  cost_usd: number | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface TaskEvent {
  id: number;
  task_id: number;
  kind: "text" | "tool" | "tool_result" | "result" | "error" | "system";
  summary: string;
  created_at: string;
}

/** Live messages owned by work (see backend hub). */
export type WorkLiveMessage =
  | { type: "task"; task: Task }
  | { type: "task_event"; office_id: number; employee_id: number; event: TaskEvent };
