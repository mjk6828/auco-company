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
  version: number;
  created_at: string;
  updated_at: string;
}

export interface RunDetail {
  run: WorkflowRun;
  /** Every task the run made, oldest first (a retried node has more than one). Results are agent output. */
  tasks: Task[];
}

/** What the editor holds. */
export interface WorkflowDraft {
  title: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

/** Live messages owned by workflow (see backend work/infrastructure/live.py). */
export type WorkflowLiveMessage =
  | { type: "workflow"; workflow: Workflow }
  | { type: "workflow_removed"; office_id: number; workflow_id: number }
  | { type: "run"; run: WorkflowRun };
