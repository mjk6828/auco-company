import type { Task } from "../types";
import { parseServerTime } from "./display";

/** How many reports the 📥 보고함 keeps (the server's default page). */
export const REPORT_LIMIT = 30;

/** 📥 보고함 takes finished work (done or failed), not meeting talk or cancelled work. Same rule as the server's. */
export function isReport(t: Task): boolean {
  return (t.status === "done" || t.status === "failed") && !t.kind.startsWith("meeting_");
}

/** A live task change applied to the report list (newest first, by id): a new report goes in, nothing else changes. */
export function applyReport(list: Task[], t: Task, officeId: number): Task[] {
  if (t.office_id !== officeId || !isReport(t)) return list;
  const rest = list.filter((x) => x.id !== t.id);
  return [t, ...rest].sort((a, b) => b.id - a.id).slice(0, REPORT_LIMIT);
}

/** "오후 3:05" today, "12월 18일 오후 3:05" on another day. */
export function reportTime(iso: string, now = new Date()): string {
  const d = new Date(parseServerTime(iso));
  const time = d.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === now.toDateString()
    ? time
    : `${d.toLocaleDateString("ko-KR", { month: "long", day: "numeric" })} ${time}`;
}
