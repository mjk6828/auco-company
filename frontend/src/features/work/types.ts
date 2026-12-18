export type TaskStatus = "queued" | "running" | "done" | "failed" | "cancelled";
/** order = the owner wrote it, routine = the employee's default work ("▶ 기본 업무"). */
export type TaskKind = "order" | "routine";

export interface Task {
  id: number;
  office_id: number;
  employee_id: number;
  prompt: string;
  kind: TaskKind;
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

/** Result of "☀️ 모두 출근": who started, and who was skipped and why (reason is a Korean sentence). */
export interface MorningResult {
  started: Task[];
  skipped: { employee_id: number; name: string; reason: string }[];
}

/** Live messages owned by work (see backend hub). */
export type WorkLiveMessage =
  | { type: "task"; task: Task }
  | { type: "task_event"; office_id: number; employee_id: number; event: TaskEvent };
