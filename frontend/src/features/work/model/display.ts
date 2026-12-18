import type { Task, TaskEvent } from "../types";

export const TASK_STATUS: Record<Task["status"], { label: string; cls: string }> = {
  queued: { label: "대기", cls: "bg-[#fff4d6] text-[#b58300]" },
  running: { label: "진행 중", cls: "bg-[#e3f1ff] text-[#2f7fc1]" },
  done: { label: "완료", cls: "bg-[#e5f7ec] text-[#2f9461]" },
  failed: { label: "실패", cls: "bg-[#ffeaea] text-[#d14b4b]" },
  cancelled: { label: "취소", cls: "bg-[#f0eef5] text-[#7a7690]" },
};

export const EVENT_ICON: Record<TaskEvent["kind"], string> = {
  text: "💭",
  tool: "🛠️",
  tool_result: "⚠️",
  result: "✅",
  error: "😵",
  system: "📣",
};

/** Speech bubble shown over a character on the office floor. */
export type Bubble = { text: string; tone: "work" | "done" | "error" | "ask" };

export function bubbleFromEvent(ev: TaskEvent): Bubble {
  const tone = ev.kind === "result" ? "done" : ev.kind === "error" ? "error" : "work";
  return { text: `${EVENT_ICON[ev.kind]} ${ev.summary}`, tone };
}

/** Server timestamps are UTC, sometimes without a zone suffix. Milliseconds since the epoch, NaN if unreadable. */
export function parseServerTime(iso: string): number {
  const zoned = /([zZ]|[+-]\d\d(:?\d\d)?)$/.test(iso);
  // "+0000" / "+09" → "+00:00" / "+09:00" (what Date.parse understands)
  const normal = iso.replace(/([+-]\d\d)(\d\d)?$/, (_, h: string, m?: string) => `${h}:${m ?? "00"}`);
  return Date.parse(zoned ? normal : iso + "Z");
}

export function clockTime(iso: string) {
  return new Date(parseServerTime(iso)).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
}
