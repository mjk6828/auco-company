import type { Schedule, ScheduleDraft } from "../types";
import { own } from "./graph";

/** 0 = Monday, as the server's. */
export const DAY_NAMES = ["월", "화", "수", "목", "금", "토", "일"];
export const MAX_SCHEDULES = 5;
export const STEP_MINUTES = 5;

export const PRESETS: { label: string; days: number[] }[] = [
  { label: "매일", days: [0, 1, 2, 3, 4, 5, 6] },
  { label: "평일", days: [0, 1, 2, 3, 4] },
  { label: "주말", days: [5, 6] },
];

/** Same words as the server's `days_label`. */
export function daysLabel(days: number[]): string {
  const set = [...new Set(days)].sort((a, b) => a - b);
  if (set.length === 7) return "매일";
  if (set.join() === "0,1,2,3,4") return "평일";
  if (set.join() === "5,6") return "주말";
  return set.map((d) => DAY_NAMES[d]).join("·");
}

export function emptySchedule(blanks: string[]): ScheduleDraft {
  return { days: [0, 1, 2, 3, 4], at: "09:00", inputs: Object.fromEntries(blanks.map((b) => [b, ""])), enabled: true };
}

export function draftOfSchedule(s: Schedule, blanks: string[]): ScheduleDraft {
  return { days: [...s.days], at: s.at, inputs: Object.fromEntries(blanks.map((b) => [b, own(s.inputs, b) ?? ""])), enabled: s.enabled };
}

export function toggleDay(days: number[], day: number): number[] {
  return days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort((a, b) => a - b);
}

/** Why it can't be saved (null: it can). Same rules as the server's, said before sending. */
export function scheduleProblem(d: ScheduleDraft, blanks: string[]): string | null {
  if (d.days.length === 0) return "요일을 하나 이상 골라 주세요.";
  const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(d.at);
  if (!m) return "시각을 정해 주세요.";
  if (Number(m[2]) % STEP_MINUTES) return `시각은 ${STEP_MINUTES}분 단위로 정해 주세요.`;
  const empty = d.enabled ? blanks.find((b) => !own(d.inputs, b)?.trim()) : undefined;
  if (empty) return `빈칸 '${empty}'의 값을 채워 주세요.`;
  return null;
}

/** Blanks the picture has now that the schedule has no value for (the picture changed since). */
export function missingBlanks(s: Schedule, blanks: string[]): string[] {
  return blanks.filter((b) => !own(s.inputs, b)?.trim());
}

/** "오늘 오후 3:00", "내일 오전 9:00", "12월 22일 (월) 오전 9:00". */
export function whenLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ahead = Math.round((day(d) - day(now)) / 86_400_000);
  if (ahead === 0) return `오늘 ${time}`;
  if (ahead === 1) return `내일 ${time}`;
  const date = d.toLocaleDateString("ko-KR", { month: "long", day: "numeric" });
  return `${date} (${DAY_NAMES[(d.getDay() + 6) % 7]}) ${time}`;
}

/** The workflow's schedules, oldest first. */
export function schedulesOf(list: Schedule[], workflowId: number): Schedule[] {
  return list.filter((s) => s.workflow_id === workflowId).sort((a, b) => a.id - b.id);
}

/** The soonest turned-on schedule of these. */
export function nextOf(list: Schedule[]): Schedule | null {
  return (
    list
      .filter((s) => s.enabled && s.next_at)
      .sort((a, b) => Date.parse(a.next_at!) - Date.parse(b.next_at!))[0] ?? null
  );
}

/** A live or saved copy in (a newer version wins; equal: the one coming in). */
export function upsertSchedule(list: Schedule[], s: Schedule): Schedule[] {
  const had = list.find((x) => x.id === s.id);
  if (had && had.version > s.version) return list;
  return had ? list.map((x) => (x.id === s.id ? s : x)) : [...list, s];
}
