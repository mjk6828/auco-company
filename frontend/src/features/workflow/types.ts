import type { Task } from "@/features/work";

/** One employee node: who, the owner's order (may hold `{빈칸}`), ✋ check before the next nodes, where on the canvas. */
export interface WorkflowNode {
  id: string;
  /** null: nobody picked yet, or the employee left the office. */
  employee_id: number | null;
  prompt: string;
  confirm: boolean;
  x: number;
  y: number;
}

/** A → B: B starts when A is done, and gets A's result. */
export interface WorkflowEdge {
  source: string;
  target: string;
}

/** 🧩 a saved workflow (backend work/application/workflows.py `WorkflowView`). */
export interface Workflow {
  id: number;
  office_id: number;
  title: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  /** `{이름}` blanks in the orders, filled in at each run. */
  blanks: string[];
  /** Bumped by every change: saving from an older one is refused. */
  version: number;
  created_at: string;
  updated_at: string;
}

export type NodeState = "pending" | "running" | "waiting" | "done" | "failed" | "skipped";
export type RunStatus = "running" | "waiting" | "done" | "failed" | "cancelled";

/** One run: its own copy of the picture (blanks filled in) and where every node is (`RunView`). */
export interface WorkflowRun {
  id: number;
  office_id: number;
  /** null: the workflow was deleted since. */
  workflow_id: number | null;
  title: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  inputs: Record<string, string>;
  states: Record<string, NodeState>;
  status: RunStatus;
  failure: string | null;
  /** ⏰ started by this schedule (null: by the owner's ▶). */
  schedule_id: number | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface RunDetail {
  run: WorkflowRun;
  /** Every task the run made, oldest first (a retried node has more than one). Results are agent output. */
  tasks: Task[];
}

/** ⏰ a workflow's schedule (backend work/application/schedules.py `ScheduleView`). Times: this computer's. */
export interface Schedule {
  id: number;
  office_id: number;
  workflow_id: number;
  /** 0 = Monday … 6 = Sunday. */
  days: number[];
  /** "HH:MM", local time. */
  at: string;
  /** "평일 09:00" */
  label: string;
  /** Values for the picture's blanks (the owner's own words). */
  inputs: Record<string, string>;
  enabled: boolean;
  /** When it runs next (ISO, UTC); null while turned off. */
  next_at: string | null;
  /** The last time it came round, and the run it started then or why it didn't. */
  last_at: string | null;
  last_run_id: number | null;
  last_note: string | null;
  version: number;
}

export interface ScheduleDraft {
  days: number[];
  at: string;
  inputs: Record<string, string>;
  enabled: boolean;
}

/** What the editor holds. */
export interface WorkflowDraft {
  title: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

/** ✨ AI로 그리기's answer (backend work/application/workflow_draft.py): never saved; agent output, text only. */
export interface AiWorkflowDraft {
  title: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  blanks: string[];
  /** Empty, or a line or two about a step no employee really fits. */
  advice: string;
}

/** Live messages owned by workflow (see backend work/infrastructure/live.py). */
export type WorkflowLiveMessage =
  | { type: "workflow"; workflow: Workflow }
  | { type: "workflow_removed"; office_id: number; workflow_id: number }
  | { type: "run"; run: WorkflowRun }
  | { type: "schedule"; schedule: Schedule }
  | { type: "schedule_removed"; office_id: number; workflow_id: number; schedule_id: number };
