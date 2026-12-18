import type { Issue, IssueStatus, ItemState, MeetingNote, Plan, Priority } from "../types";

/** Limits checked again by the backend (work/domain/issue.py, meeting_brief.py). */
export const MAX_TITLE = 100;
export const MAX_BODY = 4000;
export const MAX_NOTE = 1000;
export const MAX_ROUNDS = 2;
export const MAX_PLAN_ITEMS = 8;
export const MAX_PLAN_PROMPT = 2000;
export const MAX_ATTENDEES = 4;

export const STATUS_LABEL: Record<IssueStatus, { label: string; cls: string }> = {
  open: { label: "📌 열림", cls: "bg-[#fff4d6] text-[#b58300]" },
  meeting: { label: "🗣️ 회의 중", cls: "bg-[#efe7ff] text-[#7a52c7]" },
  planned: { label: "📝 계획 확인", cls: "bg-[#ffe9e0] text-[#d0603a]" },
  in_progress: { label: "⌨️ 진행 중", cls: "bg-[#e3f1ff] text-[#2f7fc1]" },
  reporting: { label: "✍️ 보고 쓰는 중", cls: "bg-[#e3f1ff] text-[#2f7fc1]" },
  review: { label: "👀 검토 대기", cls: "bg-[#ffe9e0] text-[#d0603a]" },
  done: { label: "✅ 완료", cls: "bg-[#e5f7ec] text-[#2f9461]" },
  closed: { label: "🗂️ 닫힘", cls: "bg-[#f0eef5] text-[#7a7690]" },
  failed: { label: "😵 멈춤", cls: "bg-[#ffeaea] text-[#d14b4b]" },
};

export const PRIORITY_LABEL: Record<Priority, string> = { high: "🔥 높음", normal: "보통", low: "🌱 낮음" };

/** The board, top to bottom. "확인해 주세요" holds everything waiting for the owner. */
export const COLUMNS: { key: string; title: string; statuses: IssueStatus[] }[] = [
  { key: "owner", title: "🙋 확인해 주세요", statuses: ["planned", "review", "failed"] },
  { key: "open", title: "📌 열림", statuses: ["open"] },
  { key: "meeting", title: "🗣️ 회의 중", statuses: ["meeting"] },
  { key: "working", title: "⌨️ 진행 중", statuses: ["in_progress", "reporting"] },
  { key: "ended", title: "🗂️ 끝난 이슈", statuses: ["done", "closed"] },
];

const PRIORITY_ORDER: Record<Priority, number> = { high: 0, normal: 1, low: 2 };

export function byColumn(issues: Issue[]): { key: string; title: string; issues: Issue[] }[] {
  return COLUMNS.map((c) => ({
    ...c,
    issues: issues
      .filter((i) => c.statuses.includes(i.status))
      .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || b.id - a.id),
  }));
}

/** Waiting for the owner's decision: the plan, the report, or a stopped issue. */
export function needsOwner(i: Issue): boolean {
  return i.status === "planned" || i.status === "review" || i.status === "failed";
}

/** Keep the board in step with one live update (newest first). */
export function applyIssue(list: Issue[], issue: Issue): Issue[] {
  return [issue, ...list.filter((i) => i.id !== issue.id)].sort((a, b) => b.id - a.id);
}

/** The board after a fresh GET, with live updates that arrived while it loaded applied on top. */
export function mergeSnapshot(snapshot: Issue[], liveDuringLoad: Issue[]): Issue[] {
  return liveDuringLoad.reduce(applyIssue, [...snapshot].sort((a, b) => b.id - a.id));
}

/** Add a live note to the minutes (once, in order). */
export function applyNote(minutes: MeetingNote[], note: MeetingNote): MeetingNote[] {
  if (minutes.some((n) => n.id === note.id)) return minutes;
  return [...minutes, note].sort((a, b) => a.id - b.id);
}

/** Fetched minutes plus the notes heard live while that fetch was on its way (it may not have them yet). */
export function withHeard(minutes: MeetingNote[], heard: MeetingNote[]): MeetingNote[] {
  return heard.reduce(applyNote, minutes);
}

/** The minutes grouped by meeting, newest meeting first. */
export function meetingsOf(minutes: MeetingNote[]): { meeting: number; notes: MeetingNote[] }[] {
  const by = new Map<number, MeetingNote[]>();
  for (const n of minutes) by.set(n.meeting, [...(by.get(n.meeting) ?? []), n]);
  return [...by.entries()].sort((a, b) => b[0] - a[0]).map(([meeting, notes]) => ({ meeting, notes }));
}

/** Which buttons the owner gets for an issue in this state. */
export function actionsFor(status: IssueStatus) {
  return {
    start: status === "open" || status === "failed",
    edit: status === "open",
    approve: status === "planned",
    editPlan: status === "planned",
    rethink: status === "planned" || status === "review" || status === "failed",
    finish: status === "review",
    close: !["done", "closed"].includes(status),
  };
}

/** claude runs one meeting takes: the lead opens, each attendee speaks per round, the lead closes. */
export function meetingCalls(colleagues: number, rounds: number): number {
  return 2 + Math.min(colleagues, MAX_ATTENDEES) * rounds;
}

/** claude runs the approved plan takes: one per item plus the lead's report. */
export function planCalls(plan: Plan): number {
  return plan.tasks.length + 1;
}

export const ITEM_STATE: Record<ItemState, { label: string; cls: string }> = {
  waiting: { label: "⏳ 앞 업무 기다림", cls: "text-ink-soft" },
  ready: { label: "🟢 시작 가능", cls: "text-[#2f9461]" },
  running: { label: "⌨️ 하는 중", cls: "text-[#2f7fc1]" },
  done: { label: "✅ 끝남", cls: "text-[#2f9461]" },
  failed: { label: "❌ 실패", cls: "text-[#d14b4b]" },
  skipped: { label: "⏭️ 건너뜀", cls: "text-[#7a7690]" },
};

// ---------- editing the plan before approving ----------

/** Remove item `index`; `after` lists of later items are renumbered and lose the removed one. */
export function removeItem(plan: Plan, index: number): Plan {
  return {
    ...plan,
    tasks: plan.tasks
      .filter((_, i) => i !== index)
      .map((t) => ({ ...t, after: t.after.filter((a) => a !== index).map((a) => (a > index ? a - 1 : a)) })),
  };
}

/** Toggle "item `index` comes after item `before`" (only earlier items can be chosen). */
export function toggleAfter(plan: Plan, index: number, before: number): Plan {
  if (before >= index || before < 0) return plan;
  return {
    ...plan,
    tasks: plan.tasks.map((t, i) => {
      if (i !== index) return t;
      const after = t.after.includes(before) ? t.after.filter((a) => a !== before) : [...t.after, before];
      return { ...t, after: after.sort((a, b) => a - b) };
    }),
  };
}

/** The same checks as the backend's Plan.parse, for instant feedback (null: fine). */
export function planProblem(plan: Plan, memberIds: number[]): string | null {
  if (plan.tasks.length < 1 || plan.tasks.length > MAX_PLAN_ITEMS)
    return `업무 계획에는 업무가 1~${MAX_PLAN_ITEMS}개 있어야 해요.`;
  for (const [i, t] of plan.tasks.entries()) {
    if (!memberIds.includes(t.assignee_id)) return `${i + 1}번 업무의 담당자가 이 사무실에 없어요.`;
    if (!t.prompt.trim()) return `${i + 1}번 업무 내용을 적어 주세요.`;
    if (t.prompt.length > MAX_PLAN_PROMPT) return `${i + 1}번 업무 내용은 ${MAX_PLAN_PROMPT}자까지예요.`;
    if (t.after.some((a) => a < 0 || a >= i)) return `${i + 1}번 업무는 앞선 업무만 기다릴 수 있어요.`;
  }
  return null;
}
