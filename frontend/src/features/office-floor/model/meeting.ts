// Who sits where in the meeting room, from the office's issues.
import type { Issue } from "@/features/issues";
import { MEETING_SEATS } from "./layout";

/**
 * Employee id → meeting seat, for the issue being discussed (the oldest one if two meet at once: one room).
 * The lead takes seat 0; the attendees the lead invited follow in order. Before the lead has invited anyone,
 * only the lead is in the room.
 */
export function meetingSeats(issues: Issue[]): Map<number, number> {
  const seats = new Map<number, number>();
  const meeting = issues.filter((i) => i.status === "meeting" && i.lead_id !== null).sort((a, b) => a.id - b.id)[0];
  if (!meeting) return seats;
  seats.set(meeting.lead_id!, 0);
  for (const id of meeting.attendees) {
    if (seats.size >= MEETING_SEATS.length) break;
    if (!seats.has(id)) seats.set(id, seats.size);
  }
  return seats;
}

/** The lead's handoff walk when a plan starts: each assignee once, in plan order, never the lead. */
export function handoffOrder(issue: Issue): number[] {
  const out: number[] = [];
  for (const t of issue.plan?.tasks ?? []) {
    if (t.assignee_id !== issue.lead_id && !out.includes(t.assignee_id)) out.push(t.assignee_id);
  }
  return out;
}

/**
 * Whether an issue message starts the lead's handoff walk: only the planned → in_progress step as seen live.
 * `seen` is the last status per issue and is updated here; snapshots update it too (`noteSnapshot`), so a
 * change missed while offline never fires later on some unrelated update.
 */
export function startsHandoff(seen: Map<number, Issue["status"]>, issue: Issue): boolean {
  const before = seen.get(issue.id);
  seen.set(issue.id, issue.status);
  return before === "planned" && issue.status === "in_progress" && issue.lead_id !== null;
}

/** Take the statuses of a fresh snapshot as seen (no walks for what happened while we were not watching). */
export function noteSnapshot(seen: Map<number, Issue["status"]>, issues: Issue[]) {
  for (const i of issues) seen.set(i.id, i.status);
}

/** What a speaker's bubble shows of what they said in the meeting (agent text: the map draws it as text). */
export function speechBubble(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return `🗣️ ${line.length > 60 ? line.slice(0, 59) + "…" : line}`;
}
