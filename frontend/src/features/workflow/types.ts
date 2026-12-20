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

/** 채울 칸: what to write in a blank, and an example (the owner's own words). */
export interface FieldGuide {
  hint: string;
  example: string;
}

/** 📋 결과물 모양: how the 결과물 card offers to copy it (그냥 글 / 📝 블로그 글 / 📺 유튜브 영상). */
export type ResultFormat = "plain" | "blog" | "youtube";

/** 📋 how a finished run's 결과물 was used (null: not rated). */
export type RunRating = "used" | "edited" | "unused";

/** 📋 a saved recipe, called a workflow in code (backend work/application/workflows.py `WorkflowView`). */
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
  /** 📋 the recipe card's one line (≤80). */
  about: string;
  /** 채울 칸 guides, only for blanks it has. */
  fields: Record<string, FieldGuide>;
  /** The node chosen as the 결과물 (null: the last node). */
  deliverable: string | null;
  /** The node whose result is the 결과물: the chosen one or the last. */
  result_node: string | null;
  /** 📤 발행 단계: ready (발행 직전까지) · confirm (확인 후 올리기) · auto (🤖 자동, only via `auto-publish`). */
  publish_stage: PublishStage;
  /** 📤 where a finished run goes (null: nowhere, the stage is "ready"). */
  publish_to: PublishTarget | null;
  /** 📤 why the app turned 🤖 off ("" when it didn't). */
  auto_off_reason: string;
  /** 📤 when 🤖 was turned on: only runs started after it go up by themselves */
  auto_since?: string | null;
  /** 📋 결과물 모양 (missing on older backends: "plain"). */
  result_format?: ResultFormat;
}

/** 📤 발행 단계 (docs/specs/2026-12-20-publish.md). */
export type PublishStage = "ready" | "confirm" | "auto";

/** 📤 발행 대상: a GitHub PR of the branch `auco/<the value of blank branch_blank>`. */
export interface PublishTarget {
  kind: "github_pr";
  branch_blank: string;
}

/** 📤 what 올리기 would do for a run (backend work/application/publish.py `PublishPreview`). Nothing is sent yet. */
export interface PublishPreview {
  kind: string;
  /** owner/name, null when it can't go (see `problem`). */
  repo: string | null;
  branch: string | null;
  title: string;
  /** Default: the 결과물 (agent output, plain text only). */
  body: string;
  /** Why it can't go now: the button is off. */
  problem: string | null;
  /** The PR URL if this run already went up. */
  published: string | null;
}

export type PublishStatus = "published" | "failed" | "unsure";

/** 📤 one try at publishing a run (`PublicationView`). */
export interface Publication {
  id: number;
  run_id: number;
  workflow_id: number | null;
  kind: string;
  repo: string;
  branch: string;
  title: string;
  status: PublishStatus;
  url: string | null;
  /** Korean reason when it failed or is unsure. */
  reason: string;
  /** 🤖 the app put it up by itself. */
  auto: boolean;
  created_at: string | null;
}

/** 📤 a recipe's record, newest first, and whether to suggest 🤖 now (`PublishRecord`). */
export interface PublishRecord {
  items: Publication[];
  auto_ready: boolean;
  /** How many 👍 + published runs in a row the suggestion needs. */
  auto_after: number;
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
  /** 📋 the 결과물 node, fixed when it started (null for old runs: the last node). */
  deliverable?: string | null;
  rating?: RunRating | null;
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

/** What the editor holds. The recipe look (left out: what is saved stays) comes along for saved recipes. */
export interface WorkflowDraft {
  title: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  about?: string;
  fields?: Record<string, FieldGuide>;
  /** null: the last node. */
  deliverable?: string | null;
  /** 📤 "ready" or "confirm" ("auto" is held in the editor but never sent: see `publishBody`). Left out: unchanged. */
  publish_stage?: PublishStage;
  /** 📤 left out: unchanged, null: no target. */
  publish_to?: PublishTarget | null;
  /** 📋 결과물 모양 (left out: unchanged, "plain" for a new recipe). ✨/💬 answers never change it. */
  result_format?: ResultFormat;
}

/** ✨ 말로 짜기 / 💬 말로 고치기's answer (backend work/application/workflow_draft.py): never saved; agent output,
 * text only. No 📤 publish settings: the editor keeps its own. */
export interface AiWorkflowDraft {
  title: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  blanks: string[];
  about: string;
  /** 채울 칸 guides, only for blanks it has. */
  fields: Record<string, FieldGuide>;
  /** null: the last node. */
  deliverable: string | null;
  /** Empty, or a line or two about a step no employee really fits. */
  advice: string;
  /** 💬 what it changed, a few short lines (empty for a new draft). */
  changes: string[];
}

/** 💬 the recipe in the editor, sent to be changed (`current`; checked like a save). */
export interface RecipeNow {
  title: string;
  about: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  fields: Record<string, FieldGuide> | null;
  deliverable: string | null;
}

/** 💬 결과로 고치기: the finished run of a saved recipe the AI looks at while changing that recipe. */
export interface RunLook {
  workflowId: number;
  runId: number;
}

/** Live messages owned by workflow (see backend work/infrastructure/live.py). */
export type WorkflowLiveMessage =
  | { type: "workflow"; workflow: Workflow }
  | { type: "workflow_removed"; office_id: number; workflow_id: number }
  | { type: "run"; run: WorkflowRun }
  | { type: "publication"; publication: Publication }
  | { type: "schedule"; schedule: Schedule }
  | { type: "schedule_removed"; office_id: number; workflow_id: number; schedule_id: number };
