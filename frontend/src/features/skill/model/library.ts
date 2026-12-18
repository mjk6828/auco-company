import type { Skill, SkillStatus, SourceKind } from "../types";

/** Same limit as the backend (staff/domain/employee.py MAX_SKILLS). */
export const MAX_SKILLS_PER_EMPLOYEE = 8;

export const STATUS_LABEL: Record<SkillStatus, { label: string; cls: string }> = {
  pending: { label: "👀 검토 대기", cls: "bg-[#fff4d6] text-[#b58300]" },
  active: { label: "✅ 사용 중", cls: "bg-[#e5f7ec] text-[#2f9461]" },
  disabled: { label: "💤 꺼 둠", cls: "bg-[#f0eef5] text-[#7a7690]" },
};

export const SOURCE_LABEL: Record<SourceKind, string> = {
  local: "💻 이 컴퓨터",
  github: "🐙 GitHub",
  zip: "📦 zip 주소",
};

/**
 * Front-matter settings that change what claude may do when the skill runs. The backend already took them
 * out of SKILL.md; the review card shows them up front so the owner knows what the author wanted.
 */
const RISKY: Record<string, string> = {
  "allowed-tools": "묻지 않고 쓸 도구를 정하려 했어요",
  hooks: "실행 중에 명령을 걸어 두려 했어요",
  model: "다른 모델로 바꾸려 했어요",
  "!`명령`": "열 때 셸 명령을 실행하려 했어요 (글로 바꿔 막았어요)",
  "disable-model-invocation": "자동으로 쓰이는 방식을 바꾸려 했어요",
  context: "실행 방식을 바꾸려 했어요",
  agent: "다른 에이전트로 실행하려 했어요",
  "(알 수 없는 설정)": "읽을 수 없는 설정 줄이 있었어요 (위 설정을 숨겼을 수 있어요)",
};

export interface Risk {
  key: string;
  why: string;
}

/** Stripped keys split into the ones worth a warning and the rest (metadata like `type`, `scenarios`). */
export function splitStripped(keys: readonly string[]): { risky: Risk[]; other: string[] } {
  const risky: Risk[] = [];
  const other: string[] = [];
  for (const k of keys) {
    const base = k.replace(/ \(두 번째\)$/, "").toLowerCase();
    if (base in RISKY) risky.push({ key: k, why: RISKY[base] });
    else other.push(k);
  }
  return { risky, other };
}

// Invisible or direction-changing characters: text a person cannot see but the model reads.
const HIDDEN = /[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]|[\u{E0000}-\u{E007F}]/gu;

/** SKILL.md made safe to read: hidden characters become a visible marker, and how many there were. */
export function revealHidden(text: string): { text: string; hidden: number } {
  let hidden = 0;
  const out = text.replace(HIDDEN, (c) => {
    hidden += 1;
    return `⟦U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟧`;
  });
  return { text: out, hidden };
}

/**
 * The skill ids an employee form should send. Picks are kept as changes (added/removed) and applied to the
 * employee's latest list, so a skill another tab took off is not put back by an unrelated save.
 * Ids no longer in the library are dropped (they were deleted), and a new hire only gets skills in use.
 */
export function skillsToSend(
  latest: readonly number[],
  added: ReadonlySet<number>,
  removed: ReadonlySet<number>,
  library: readonly Skill[] | null,
  hiring: boolean,
): number[] {
  const ids = [...latest.filter((i) => !removed.has(i)), ...[...added].filter((i) => !latest.includes(i))];
  if (!library) return ids;
  const known = new Map(library.map((s) => [s.id, s]));
  return ids.filter((i) => known.has(i) && (!hiring || known.get(i)!.status === "active"));
}

/** Skills that fit a role well (names as authored; matched loosely against slug and name). */
const ROLE_SKILLS: Record<string, string[]> = {
  기획자: ["prd-development", "user-story", "prioritization-advisor", "problem-statement"],
  디자이너: ["customer-journey-map", "storyboard"],
  리서처: ["competitive-research-snapshot", "discovery-interview-prep"],
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9가-힣]+/g, "-").replace(/^-|-$/g, "");

/** Usable skills recommended for this role, in the library's order. */
export function recommendedFor(role: string, skills: readonly Skill[]): Skill[] {
  const wanted = new Set((ROLE_SKILLS[role] ?? []).map(norm));
  if (wanted.size === 0) return [];
  return skills.filter((s) => s.status === "active" && (wanted.has(norm(s.slug)) || wanted.has(norm(s.name))));
}

/** Toggle a skill in an employee's list, keeping the limit. Returns the same list when nothing changes. */
export function toggleSkill(ids: readonly number[], id: number): number[] {
  if (ids.includes(id)) return ids.filter((i) => i !== id);
  if (ids.length >= MAX_SKILLS_PER_EMPLOYEE) return [...ids];
  return [...ids, id];
}

/** Apply a live/answered skill to a list (newest first stays the order the server gave). */
export function applySkill(list: readonly Skill[], skill: Skill): Skill[] {
  const i = list.findIndex((s) => s.id === skill.id);
  if (i < 0) return [...list, skill];
  const next = [...list];
  next[i] = skill;
  return next;
}

/** A first load (older) merged with live changes that arrived while it was in flight. */
export function mergeSnapshot(snapshot: readonly Skill[], live: readonly Skill[], removed: ReadonlySet<number>): Skill[] {
  let out = snapshot.filter((s) => !removed.has(s.id));
  for (const s of live) if (!removed.has(s.id)) out = applySkill(out, s);
  return out;
}

export const shortHash = (h: string) => h.slice(0, 10);

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}
