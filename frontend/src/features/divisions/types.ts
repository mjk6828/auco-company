/** 🏢 Division issues: work the owner posts to a division, split between its teams. See docs/specs/2026-12-19-division.md. */
export type DivisionIssueStatus =
  | "open"
  | "meeting" // the head and the teams' leads talk it over (no tools)
  | "split_ready" // the head's split waits for the owner
  | "running" // the teams work their parts (each a normal issue on its board)
  | "collecting" // the head puts the team reports together
  | "review" // the division report waits for the owner
  | "done"
  | "closed"
  | "failed";

/** Where one part stands. "proposed": the split is not approved yet. */
export type PartState = "proposed" | "waiting" | "blocked" | "ready" | "started" | "done" | "closed" | "skipped";

export interface Part {
  index: number;
  office_id: number;
  team: string;
  /** Written by the head (an agent) or edited by the owner: render as text only. */
  title: string;
  body: string;
  /** 0-based indexes of earlier parts whose team issues must be ✅ done first. */
  after: number[];
  state: PartState;
  issue_id: number | null;
  /** The team issue's own status, or "gone" (its office closed). */
  issue_status: string | null;
}

export interface DivisionIssue {
  id: number;
  division_id: number;
  title: string;
  body: string;
  priority: "low" | "normal" | "high";
  office_ids: number[];
  status: DivisionIssueStatus;
  head_id: number | null;
  head_office_id: number | null;
  split_summary: string | null;
  /** Names the split as it is now: ✏️ and ▶ 나누기 send it back. */
  split_key: string | null;
  parts: Part[];
  /** The head's division report (agent text: render as text only). */
  report: string | null;
  notes: string[];
  failure: string | null;
  /** What 🔁 does after a failure: meet again, or collect again. */
  failed_in: "meeting" | "collect" | null;
  created_at: string | null;
  updated_at: string | null;
}

/** One thing said in a division meeting. `text` is agent output: render as text only. speaker_id 0: an empty seat. */
export interface DivisionNote {
  id: number;
  division_issue_id: number;
  meeting: number;
  speaker_id: number;
  office_id: number;
  kind: "open" | "opinion" | "close";
  text: string;
  created_at: string | null;
}

export interface DivisionIssueDetail {
  issue: DivisionIssue;
  notes: DivisionNote[];
}

/** A part as the owner edits it in the split card. */
export interface PartDraft {
  office_id: number;
  title: string;
  body: string;
  after: number[];
}

/** A team of the division, with its staff (from the lobby's office list). */
export interface TeamInfo {
  id: number;
  name: string;
  division_id?: number | null;
  employees: { id: number; name: string; is_lead: boolean }[];
}

/** Live messages owned by divisions (see backend work/infrastructure/live.py). */
export type DivisionLiveMessage =
  | { type: "division_issue"; division_id: number; issue_id: number }
  | { type: "division_note"; division_id: number; note: DivisionNote };
