import type { Task } from "@/features/work";

/** Where an issue is. See docs/specs/2026-12-19-issue-meeting.md. */
export type IssueStatus =
  | "open" // posted, nobody took it yet
  | "meeting" // the team is meeting about it
  | "planned" // the lead's plan waits for the owner
  | "in_progress" // the plan runs
  | "reporting" // the lead writes the report
  | "review" // the report waits for the owner
  | "done"
  | "closed" // dropped by the owner
  | "failed"; // stopped (see `failure`); can meet again

export type Priority = "low" | "normal" | "high";

export interface PlanItem {
  assignee_id: number;
  /** The work order as the assignee gets it. Written by the lead (an agent): render as text only. */
  prompt: string;
  /** 0-based indexes of earlier items that must finish first. */
  after: number[];
}

export interface Plan {
  summary: string;
  tasks: PlanItem[];
  /** Names this exact plan (from the server). ▶ 진행 sends it back so a plan changed since is not run. */
  key: string;
}

export interface Issue {
  id: number;
  office_id: number;
  title: string;
  body: string;
  priority: Priority;
  status: IssueStatus;
  lead_id: number | null;
  rounds: number;
  /** How many meetings were held (minutes carry the meeting number). */
  meetings: number;
  /** Chosen by the lead when the current meeting opened. */
  attendees: number[];
  plan: Plan | null;
  /** The lead's report (agent text: render as text only). */
  report: string | null;
  /** The owner's "다시 회의" memos. */
  notes: string[];
  failure: string | null;
  created_at: string | null;
  updated_at: string | null;
  /** 🐙 the GitHub issue it was imported from (null: the owner wrote it here). */
  github?: IssueGitHub | null;
  /** 🏢 a team's share of this division issue (null: an ordinary issue). */
  parent_id?: number | null;
  part_index?: number | null;
  /** 🏢 what the earlier teams reported (their leads' reports: agent text, render as text only). */
  handoff?: { team: string; text: string }[];
}

/** 🐙 Where an imported issue came from. `url` is made by the server from the checked repo and number. */
export interface IssueGitHub {
  repo: string;
  number: number;
  url: string;
  /** What GitHub said when last read. */
  state: "open" | "closed" | null;
  synced_at: string | null;
  /** 🐙 the last lead report the owner posted there (a github.com comment URL made by the server). */
  comment_url?: string | null;
  commented_at?: string | null;
}

/** Can this office import GitHub issues (its folder's `origin`, the owner's `gh` login)? */
export interface GitHubStatus {
  repo: string | null;
  ok: boolean;
  /** Korean, empty when ok. */
  reason: string;
}

/** An open GitHub issue to pick from. Title, body, labels and author are written by anyone: text only. */
export interface GitHubItem {
  number: number;
  title: string;
  /** The first 1000 characters (the import reads it again in full). */
  body: string;
  labels: string[];
  author: string;
  updated_at: string;
  url: string;
  imported_issue_id: number | null;
}

export interface GitHubImport {
  created: Issue[];
  skipped: { number: number; reason: string }[];
}

export type NoteKind = "open" | "opinion" | "close";

/** One thing said in a meeting. `text` is agent output: render as text only. */
export interface MeetingNote {
  id: number;
  issue_id: number;
  meeting: number;
  speaker_id: number;
  kind: NoteKind;
  round: number;
  text: string;
  created_at: string | null;
}

/** Where one plan item stands (backend `ItemState`). */
export type ItemState = "waiting" | "ready" | "running" | "done" | "failed" | "skipped";

export interface IssueDetail {
  issue: Issue;
  minutes: MeetingNote[];
  /** Every task the issue made (meeting turns, plan work, the report), oldest first. */
  tasks: Task[];
  /** Per plan item of the current round; empty without a plan. */
  progress: ItemState[];
  /** Per plan item: the task made for it in the current round. */
  plan_tasks: (number | null)[];
}

/** Live messages owned by issues (see backend work/infrastructure/live.py). */
export type IssueLiveMessage =
  | { type: "issue"; issue: Issue }
  | { type: "meeting_note"; office_id: number; note: MeetingNote };
