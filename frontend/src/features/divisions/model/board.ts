import type { DivisionIssue, DivisionIssueStatus, DivisionNote, Part, PartDraft, PartState } from "../types";

export const MAX_TEAMS = 4;
export const MAX_TITLE = 100;
export const MAX_BODY = 4000;
export const MAX_PART_BODY = 2000;
export const MAX_NOTE = 1000;

export const STATUS_LABEL: Record<DivisionIssueStatus, { label: string; cls: string }> = {
  open: { label: "📝 대기", cls: "bg-[#f0eef5] text-ink-soft" },
  meeting: { label: "🗣️ 본부 회의", cls: "bg-[#e8f1ff] text-[#3b6fd1]" },
  split_ready: { label: "✋ 나누기 확인", cls: "bg-[#fff1ec] text-[#d1572b]" },
  running: { label: "🏃 팀별 진행", cls: "bg-[#e8f8ee] text-[#2f8a4f]" },
  collecting: { label: "📝 보고 모으는 중", cls: "bg-[#e8f1ff] text-[#3b6fd1]" },
  review: { label: "✋ 보고 확인", cls: "bg-[#fff1ec] text-[#d1572b]" },
  done: { label: "✅ 완료", cls: "bg-[#e8f8ee] text-[#2f8a4f]" },
  closed: { label: "🗂️ 닫힘", cls: "bg-[#eeeeee] text-ink-soft" },
  failed: { label: "😵 멈춤", cls: "bg-[#ffeaea] text-[#b23b3b]" },
};

export const PART_LABEL: Record<PartState, string> = {
  proposed: "제안",
  waiting: "⏳ 앞 팀 기다리는 중",
  blocked: "✋ 앞 팀이 못 끝냄",
  ready: "곧 시작",
  started: "🏃 팀에서 진행 중",
  done: "✅ 끝남",
  closed: "🗂️ 못 함(닫힘)",
  skipped: "⏭️ 건너뜀",
};

/** A part's team issue that stopped (failed): the division waits for the owner there. */
export function partStuck(p: Part): boolean {
  return p.state === "started" && p.issue_status === "failed";
}

/** Does the owner have something to do on it (a badge on the board)? */
export function needsOwner(i: DivisionIssue): boolean {
  return (
    i.status === "split_ready" ||
    i.status === "review" ||
    i.status === "failed" ||
    (i.status === "running" && i.parts.some((p) => p.state === "blocked" || partStuck(p) || p.issue_status === "review" || p.issue_status === "planned"))
  );
}

/** claude calls of a division meeting: the head opens and closes, every other team's lead speaks once. */
export function meetingCalls(teams: number, headTakesPart: boolean): number {
  return 2 + Math.max(0, teams - (headTakesPart ? 1 : 0));
}

/** The order words for a part: "1번 몫 다음" etc. */
export function afterLabel(after: number[]): string {
  return after.length === 0 ? "바로 시작" : `${after.map((a) => `${a + 1}번`).join(", ")} 몫 ✅ 뒤`;
}

export function draftOf(parts: Part[]): PartDraft[] {
  return parts.map((p) => ({ office_id: p.office_id, title: p.title, body: p.body, after: [...p.after] }));
}

/** Drop part `index`: later parts' `after` move down by one, and what pointed at it goes. */
export function removePart(parts: PartDraft[], index: number): PartDraft[] {
  return parts
    .filter((_, i) => i !== index)
    .map((p) => ({ ...p, after: p.after.filter((a) => a !== index).map((a) => (a > index ? a - 1 : a)) }));
}

/** Tick or untick "after part `a`" on part `index` (only earlier parts count). */
export function toggleAfter(parts: PartDraft[], index: number, a: number): PartDraft[] {
  if (a >= index) return parts;
  return parts.map((p, i) =>
    i !== index ? p : { ...p, after: p.after.includes(a) ? p.after.filter((x) => x !== a) : [...p.after, a].sort((x, y) => x - y) },
  );
}

/** What blocks saving the edited split (Korean), or null. */
export function draftProblem(parts: PartDraft[]): string | null {
  if (parts.length === 0) return "팀 몫이 하나는 있어야 해요.";
  if (parts.length > MAX_TEAMS) return `팀 몫은 ${MAX_TEAMS}개까지예요.`;
  if (parts.some((p) => !p.title.trim())) return "몫마다 제목을 적어 주세요.";
  if (new Set(parts.map((p) => p.office_id)).size !== parts.length) return "한 팀은 몫을 하나만 맡아요.";
  return null;
}

/** Live notes appended once, in id order. */
export function applyNote(notes: DivisionNote[], n: DivisionNote): DivisionNote[] {
  return notes.some((x) => x.id === n.id) ? notes : [...notes, n].sort((a, b) => a.id - b.id);
}
