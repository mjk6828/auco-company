export type TaskStatus = "queued" | "running" | "done" | "failed" | "cancelled";
/**
 * order = the owner wrote it, routine = the employee's default work ("▶ 기본 업무").
 * Issue work: meeting_* = a turn in an issue's meeting (talk only), issue = one task of an approved plan,
 * report = the lead's report on the plan. workflow = one node of a 🧩 workflow run (its prompt may carry earlier
 * nodes' results, agent output: text only).
 */
export type TaskKind =
  | "order"
  | "routine"
  | "meeting_open"
  | "meeting_opinion"
  | "meeting_close"
  | "issue"
  | "report"
  | "workflow"
  | "division_open" // 🏢 the head opens a division meeting (no tools)
  | "division_opinion"
  | "division_close"
  | "division_report"; // 🏢 the head's division report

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
  /** A 🧩 workflow node: which run, which node. */
  run_id: number | null;
  node_id: string | null;
  /** 📋 issue work (its plan's tasks, meeting turns, the lead's report). */
  issue_id: number | null;
  /** 🏢 a division issue's turn (the head's or a lead's). */
  division_issue_id?: number | null;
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

export type ApprovalStatus = "pending" | "approved" | "denied" | "expired" | "cancelled";

/** An employee asking the owner before running a tool that needs permission ("❗ 승인 요청"). */
export interface Approval {
  id: number;
  task_id: number;
  employee_id: number;
  office_id: number;
  tool: string;
  /** One line, e.g. "Bash: npm test". Written from agent input: render as text only. */
  summary: string;
  /** 쉬운 말 한 줄, e.g. "naver.com 사이트의 글을 읽으려고 해요" (empty for old requests: use `summary`). Text only. */
  plain?: string;
  /** The tool input as the owner should judge it (clipped). Agent input: render as text only. */
  detail: string;
  /** "이 명령은 항상 허용" is offered (the server decided the rule is safe and exact). */
  can_remember: boolean;
  rule: string | null;
  /** 🔑 a recipe step's request: which step, and what "허용하고, 이 단계에서는 늘 …" would remember there (offer null:
   * nothing can be, e.g. joined commands). null: not a recipe step. See `model/stepGrant`. */
  step?: ApprovalStep | null;
  /** Only in a decision's answer: allowed, but "이 단계에서는 늘 허용" could not be remembered (why, in Korean). */
  note?: string;
  status: ApprovalStatus;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
}

/** 🔑 the recipe step an approval came from (backend `ApprovalView.step`). */
export interface ApprovalStep {
  node: string;
  /** "3. 토리" (empty when unknown). */
  name: string;
  /** `all`: may also be given to every step of the recipe (🌐·🏛️·📂, which only read). */
  offer: { grant: string; label?: string; all?: boolean } | null;
  /** 🌐 a web address the app did not see in this run's searches: the employee may have made it up. */
  unseen?: boolean;
}

/** Live messages owned by work (see backend hub). */
export type WorkLiveMessage =
  | { type: "task"; task: Task }
  | { type: "task_event"; office_id: number; employee_id: number; event: TaskEvent }
  | { type: "approval"; approval: Approval };
