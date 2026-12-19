import type { RoleCard, RoleCardInput, RoleDraft } from "../types";

export const DEFAULT_EMOJI = "🧑‍💼";
export const MAX_ROLE_NAME = 20; // backend role_card.MAX_ROLE_NAME
export const MAX_ROLE_CARDS = 30; // backend MAX_ROLE_CARDS
export const MAX_ROLE_TEXT = 4000; // persona and routine (backend MAX_PERSONA, MAX_CARD_ROUTINE)
export const MAX_ABOUT = 200; // ✨ "어떤 일을 하나요?" (backend role_draft.MAX_ABOUT)
export const MAX_EMOJI = 8; // code points, like the backend (one family emoji is 7)

/** What is wrong with a card emoji, or null. Counted in code points: UTF-16 `maxLength` would cut emoji in half. */
export function emojiProblem(emoji: string): string | null {
  const e = emoji.trim();
  if (/\s/.test(e)) return "이모지에는 공백을 넣을 수 없어요.";
  return [...e].length > MAX_EMOJI ? `이모지는 ${MAX_EMOJI}글자까지예요.` : null;
}

const key = (name: string) => name.trim().normalize("NFC").toLowerCase();

/** Built-in roles first (in the server's order), then the owner's cards by id. */
function ordered(list: RoleCard[]): RoleCard[] {
  const builtins = list.filter((r) => r.builtin);
  const cards = list.filter((r) => !r.builtin).sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  return [...builtins, ...cards];
}

/** Add or replace one of the owner's cards. */
export function applyRole(list: readonly RoleCard[], role: RoleCard): RoleCard[] {
  return ordered([...list.filter((r) => r.builtin || r.id !== role.id), role]);
}

export function removeRole(list: readonly RoleCard[], id: number): RoleCard[] {
  return list.filter((r) => r.builtin || r.id !== id);
}

/** A list fetched while live messages arrived: re-apply those on top of the (older) snapshot. */
export function mergeRoleSnapshot(snapshot: RoleCard[], changed: RoleCard[], removed: ReadonlySet<number>): RoleCard[] {
  let list = snapshot;
  for (const r of changed) list = applyRole(list, r);
  return list.filter((r) => r.builtin || !removed.has(r.id ?? -1));
}

export function findRole(roles: readonly RoleCard[], name: string): RoleCard | undefined {
  return roles.find((r) => key(r.name) === key(name));
}

/**
 * Switching role in the employee form brings that role's texts, but never overwrites (or refills) text the
 * owner wrote: a text is "untouched" when it is empty or exactly some role's text.
 */
export function switchRole(
  form: { persona: string; routine: string },
  role: RoleCard,
  roles: readonly RoleCard[],
  routineEdited: boolean,
  picked?: Pick<RoleCard, "persona" | "routine"> | null,
): { role: string; role_emoji: string; persona: string; routine: string } {
  // `picked`: the role chosen last, as it was then (its card may have been edited since)
  const known = picked ? [...roles, picked] : roles;
  const personaUntouched = !form.persona.trim() || known.some((r) => r.persona === form.persona);
  const routineUntouched = !routineEdited && (!form.routine.trim() || known.some((r) => r.routine === form.routine));
  return {
    role: role.name,
    role_emoji: role.emoji,
    persona: personaUntouched ? role.persona : form.persona,
    routine: routineUntouched ? role.routine : form.routine,
  };
}

/** What is wrong with a card name (Korean, shown as-is), or null. `editing`: the card being edited. */
export function roleNameProblem(name: string, roles: readonly RoleCard[], editing: number | null): string | null {
  const n = name.trim().normalize("NFC");
  if (!n) return "직무 이름을 입력해 주세요.";
  if ([...n].length > MAX_ROLE_NAME || /[\n\r\t]/.test(n)) return `직무 이름은 한 줄, ${MAX_ROLE_NAME}자까지예요.`;
  if (/['"`]/.test(n)) return "직무 이름에는 따옴표를 넣을 수 없어요.";
  const same = findRole(roles, n);
  if (same?.builtin) return `'${n}'은(는) 기본 직무예요. 다른 이름을 써 주세요.`;
  if (same && same.id !== editing) return `'${n}' 직무가 이미 있어요.`;
  return null;
}

/** A free name for a copy of `role` ("내 개발자", "내 개발자 2", …), within the length limit. */
export function copyName(role: RoleCard, roles: readonly RoleCard[]): string {
  const base = [...`내 ${role.name}`].slice(0, MAX_ROLE_NAME - 3).join("");
  if (!findRole(roles, base)) return base;
  for (let i = 2; ; i++) if (!findRole(roles, `${base} ${i}`)) return `${base} ${i}`;
}

/** "📋 복제해서 고치기": a new card's form filled from a role. */
export function copyOf(role: RoleCard, roles: readonly RoleCard[]): RoleCardInput {
  return {
    name: copyName(role, roles),
    emoji: role.emoji,
    persona: role.persona,
    routine: role.routine,
    skills: [...role.recommended_skills],
  };
}

export function cardInput(role: RoleCard): RoleCardInput {
  return { name: role.name, emoji: role.emoji, persona: role.persona, routine: role.routine, skills: [...role.skills] };
}

/**
 * "📇 지금 내용으로 직무 저장": the card the employee form would become. The form's own card is edited (the card
 * dialog is the "고칠까요?"); a built-in role becomes a new card under a free name ("내 개발자").
 */
export function formAsCard(
  form: { role: string; role_emoji: string; persona: string; routine: string },
  skills: readonly number[],
  roles: readonly RoleCard[],
): { card: RoleCard | null; initial: RoleCardInput } {
  const texts = { emoji: form.role_emoji, persona: form.persona, routine: form.routine, skills: [...skills] };
  const same = findRole(roles, form.role);
  if (same && !same.builtin) return { card: same, initial: { name: same.name, ...texts } };
  const name = same ? copyName(same, roles) : roleNameProblem(form.role, roles, null) ? "" : form.role.trim();
  return { card: null, initial: { name, ...texts } };
}

export const EMPTY_CARD: RoleCardInput = { name: "", emoji: "", persona: "", routine: "", skills: [] };

/** ✨ Would the draft replace something already chosen or written (texts, emoji, skills)? Then ask first. */
export function draftOverwrites(card: Pick<RoleCardInput, "persona" | "routine" | "emoji" | "skills">): boolean {
  return card.persona.trim() !== "" || card.routine.trim() !== "" || card.emoji.trim() !== "" || card.skills.length > 0;
}

/** Put a draft into the card form (the name stays: the owner typed it). */
export function applyDraft(card: RoleCardInput, draft: RoleDraft): RoleCardInput {
  return { ...card, emoji: draft.emoji, persona: draft.persona, routine: draft.routine, skills: [...draft.skills] };
}
