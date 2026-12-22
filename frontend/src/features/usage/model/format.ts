import type { DayRow, LimitWindow, Totals, UsageKind } from "../types";

/** minutes east of UTC, as the backend wants it */
export function tzOffset(now = new Date()): number {
  return -now.getTimezoneOffset();
}

/** "약 $0.42": an API-price estimate, never a bill */
export function money(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "$0";
  if (usd < 0.001) return "약 $0.001 미만";
  if (usd < 0.01) return `약 $${usd.toFixed(3)}`;
  if (usd < 100) return `약 $${usd.toFixed(2)}`;
  return `약 $${Math.round(usd).toLocaleString("en-US")}`;
}

export function tokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${trim(n / 1000)}K`;
  return `${trim(n / 1_000_000)}M`;
}

function trim(x: number): string {
  return x >= 100 ? String(Math.round(x)) : x.toFixed(1).replace(/\.0$/, "");
}

/** the big number: both, side by side (decided 2026-12-22) */
export function pair(t: Pick<Totals, "cost_usd" | "tokens">): string {
  return `${money(t.cost_usd)} · 토큰 ${tokens(t.tokens)}`;
}

export const KIND_LOOK: Record<UsageKind, { label: string; color: string }> = {
  order: { label: "📝 지시", color: "#7cc6fe" },
  routine: { label: "🔁 기본 업무", color: "#a0e7c8" },
  meeting: { label: "💬 회의", color: "#ffd36e" },
  issue: { label: "📌 이슈 업무", color: "#ffb1a8" },
  report: { label: "📥 보고", color: "#c9b6ff" },
  recipe: { label: "📋 레시피 단계", color: "#8fd3c1" },
  path: { label: "🔀 길 고르기", color: "#f7c59f" },
  draft: { label: "✨ AI 초안", color: "#f4a6d7" },
};
export const KIND_ORDER = Object.keys(KIND_LOOK) as UsageKind[];

export function kindLook(kind: string): { label: string; color: string } {
  return kind in KIND_LOOK ? KIND_LOOK[kind as UsageKind] : { label: kind, color: "#d8d2c8" };
}

export type Bar = { date: string; label: string; total: number; parts: { kind: string; share: number }[] };

/** Stacked day bars: each bar's height as a share of the tallest day, split by kind. */
export function dayBars(days: DayRow[]): Bar[] {
  const top = Math.max(0, ...days.map((d) => d.totals.cost_usd));
  return days.map((d) => {
    const parts = KIND_ORDER.filter((k) => (d.by_kind[k] ?? 0) > 0).map((k) => ({
      kind: k,
      share: top > 0 ? (d.by_kind[k] ?? 0) / top : 0,
    }));
    return { date: d.date, label: shortDate(d.date), total: d.totals.cost_usd, parts };
  });
}

export function shortDate(iso: string): string {
  const [, m, d] = iso.split("-");
  return m && d ? `${Number(m)}/${Number(d)}` : iso;
}

const WINDOW_NAMES: Record<string, string> = {
  five_hour: "5시간",
  seven_day: "7일",
  seven_day_opus: "7일(Opus)",
  seven_day_sonnet: "7일(Sonnet)",
};

/** "5시간 5% · 7일 17%" */
export function limitLine(windows: LimitWindow[]): string {
  return windows.map((w) => `${WINDOW_NAMES[w.name] ?? w.name} ${Math.round(w.used * 100)}%`).join(" · ");
}

export function windowName(name: string): string {
  return WINDOW_NAMES[name] ?? name;
}

/** When a window starts over, in the viewer's clock: "오후 3:00" today, else "12/24 오후 3:00". */
export function resetsAt(iso: string | null, now = new Date()): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const time = at.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
  return at.toDateString() === now.toDateString() ? time : `${at.getMonth() + 1}/${at.getDate()} ${time}`;
}

/** ⏰ "이대로면 한 주 약 $0.42": the recipe's mean × how often its turned-on schedules start it in a week. */
export function weekEstimate(avgCostUsd: number, schedules: { days: number[]; enabled: boolean }[]): number | null {
  const perWeek = schedules.filter((s) => s.enabled).reduce((n, s) => n + new Set(s.days).size, 0);
  return perWeek > 0 && avgCostUsd > 0 ? avgCostUsd * perWeek : null;
}

/** "단계 3번 + 길 고르기 2번 + 보고 1번" */
export function runParts(byKind: Partial<Record<string, number>>): string {
  const names: Record<string, string> = { recipe: "단계", path: "길 고르기", report: "보고" };
  return Object.entries(byKind)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([k, n]) => `${names[k] ?? kindLook(k).label} ${n}번`)
    .join(" + ");
}

/** Shares of a ranking (0–1 of the biggest), for the little bars next to each row. */
export function shareOf(value: number, rows: { totals: Totals }[]): number {
  const top = Math.max(0, ...rows.map((r) => r.totals.cost_usd));
  return top > 0 ? Math.max(0, value) / top : 0;
}

/** The alert's input: "" is off, else dollars in 0.01–1000 (null when it can't be read). */
export function readAlert(text: string): { ok: true; value: number | null } | { ok: false } {
  const t = text.trim().replace(/^\$/, "");
  if (t === "") return { ok: true, value: null };
  const n = Number(t);
  return Number.isFinite(n) && n >= 0.01 && n <= 1000 ? { ok: true, value: Math.round(n * 100) / 100 } : { ok: false };
}

/** The once-a-day key for the alert's browser notification (local date). */
export function alertKey(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `auco-usage-alert-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
