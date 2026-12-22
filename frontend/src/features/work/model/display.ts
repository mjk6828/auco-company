import type { Task, TaskEvent, TaskKind } from "../types";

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

/** A small tag for task kinds other than a plain order (null: no tag). */
export function kindTag(kind: TaskKind): { label: string; title: string } | null {
  switch (kind) {
    case "workflow":
      return { label: "📋 레시피", title: "레시피의 한 단계" };
    case "routine":
      return { label: "🔁 기본", title: "기본 업무" };
    case "meeting_open":
    case "meeting_opinion":
    case "meeting_close":
      return { label: "🗣️ 회의", title: "이슈 회의 차례 (도구 없이 말만 해요)" };
    case "issue":
      return { label: "📌 이슈", title: "이슈 업무 계획의 업무" };
    case "report":
      return { label: "📝 보고", title: "이슈 결과 보고" };
    case "division_open":
    case "division_opinion":
    case "division_close":
      return { label: "🏢 본부 회의", title: "본부 회의 차례 (도구 없이 말만 해요)" };
    case "division_report":
      return { label: "🏢 본부 보고", title: "본부 이슈 결과 보고 (도구 없이 팀 보고들을 모아요)" };
    default:
      return null;
  }
}

/** 💰 a task's cost as claude estimated it (API prices, not a bill): "💰 약 $0.012". Same rounding as the usage window. */
export function costLabel(usd: number | null): string {
  if (usd === null || !Number.isFinite(usd) || usd < 0) return "";
  if (usd === 0) return "💰 $0";
  if (usd < 0.001) return "💰 약 $0.001 미만";
  if (usd < 0.01) return `💰 약 $${usd.toFixed(3)}`;
  if (usd < 100) return `💰 약 $${usd.toFixed(2)}`;
  return `💰 약 $${Math.round(usd).toLocaleString("en-US")}`;
}
