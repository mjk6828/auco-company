import type { Task } from "../types";
import { parseServerTime } from "./display";

/** How many reports the 📥 보고함 keeps (the server's default page). */
export const REPORT_LIMIT = 30;

/** 📥 보고함 takes the lead's final reports (an issue's or a workflow run's end) that ended. Same rule as the server's. */
export function isReport(t: Task): boolean {
  return (t.kind === "report" || t.kind === "division_report") && (t.status === "done" || t.status === "failed");
}

/** Where a final report comes from. */
export function reportSource(t: Task): string {
  if (t.division_issue_id != null) return "🏢 본부";
  return t.run_id != null ? "🧩 워크플로우" : t.issue_id != null ? "📋 이슈" : "📝 보고";
}

/** The list's title: the report's first line ("[완료] 무엇을 — 핵심 결과"), null when there is none. */
export function reportTitle(t: Task, max = 120): string | null {
  if (t.status !== "done") return null;
  const line = (t.result ?? "").split("\n").map((l) => l.trim()).find(Boolean);
  if (!line) return null;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** How many numbered items the report lists under "■ 사용자가 할 일" (the owner's to-dos). */
export function ownerTodos(result: string | null): number {
  const lines = (result ?? "").split("\n").map((l) => l.trim());
  const start = lines.findIndex((l) => /^■\s*사용자가 할 일/.test(l));
  if (start === -1) return 0;
  let n = 0;
  for (const l of lines.slice(start + 1)) {
    if (l.startsWith("■")) break;
    if (/^\d+[.)]\s*\S/.test(l)) n++;
  }
  return n;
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
