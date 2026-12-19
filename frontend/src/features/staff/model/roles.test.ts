import { describe, expect, it } from "vitest";
import type { RoleCard } from "../types";
import {
  applyDraft,
  applyRole,
  copyName,
  copyOf,
  draftOverwrites,
  emojiProblem,
  formAsCard,
  mergeRoleSnapshot,
  removeRole,
  roleNameProblem,
  switchRole,
} from "./roles";

const role = (name: string, over: Partial<RoleCard> = {}): RoleCard => ({
  id: null,
  builtin: true,
  name,
  emoji: "💻",
  persona: `${name} persona`,
  routine: `${name} routine`,
  skills: [],
  recommended_skills: [],
  updated_at: null,
  ...over,
});
const card = (id: number, name: string, over: Partial<RoleCard> = {}) => role(name, { id, builtin: false, ...over });
const ROLES = [role("개발자"), role("QA"), card(2, "마케터"), card(5, "세일즈")];

describe("role list", () => {
  it("keeps built-in roles first and cards by id", () => {
    const list = applyRole(ROLES, card(3, "그로스"));
    expect(list.map((r) => r.name)).toEqual(["개발자", "QA", "마케터", "그로스", "세일즈"]);
    expect(applyRole(list, card(3, "그로스2")).filter((r) => r.id === 3).map((r) => r.name)).toEqual(["그로스2"]);
    expect(removeRole(list, 3).map((r) => r.name)).toEqual(["개발자", "QA", "마케터", "세일즈"]);
  });
  it("re-applies live changes on top of an older snapshot", () => {
    const merged = mergeRoleSnapshot(ROLES, [card(2, "마케팅"), card(9, "새 직무")], new Set([5]));
    expect(merged.map((r) => r.name)).toEqual(["개발자", "QA", "마케팅", "새 직무"]);
  });
});

describe("switchRole", () => {
  it("brings the role's texts and emoji when the form has untouched texts", () => {
    const next = switchRole({ persona: "개발자 persona", routine: "" }, ROLES[2], ROLES, false);
    expect(next).toEqual({ role: "마케터", role_emoji: "💻", persona: "마케터 persona", routine: "마케터 routine" });
  });
  it("keeps text the owner wrote", () => {
    expect(switchRole({ persona: "내 글", routine: "내 업무" }, ROLES[1], ROLES, false)).toMatchObject({
      persona: "내 글",
      routine: "내 업무",
    });
    // emptied on purpose: stays empty
    expect(switchRole({ persona: "", routine: "" }, ROLES[1], ROLES, true).routine).toBe("");
  });
  it("still swaps the text of the role picked last, even if its card changed since", () => {
    const old = { persona: "옛 마케터 persona", routine: "옛 마케터 routine" };
    expect(switchRole(old, ROLES[1], ROLES, false, old)).toMatchObject({ persona: "QA persona", routine: "QA routine" });
  });
});

describe("roleNameProblem", () => {
  it("follows the server's rules", () => {
    expect(roleNameProblem("  ", ROLES, null)).toMatch("입력");
    expect(roleNameProblem("가".repeat(21), ROLES, null)).toMatch("20자");
    expect(roleNameProblem("PM's", ROLES, null)).toMatch("따옴표");
    expect(roleNameProblem("qa", ROLES, null)).toMatch("기본 직무");
    expect(roleNameProblem(" 마케터 ", ROLES, null)).toMatch("이미");
    expect(roleNameProblem("마케터", ROLES, 2)).toBeNull(); // its own name
    expect(roleNameProblem("가".repeat(20), ROLES, null)).toBeNull();
    expect(roleNameProblem("개발자".normalize("NFD"), ROLES, null)).toMatch("기본 직무");
  });
});

describe("copies", () => {
  it("picks a free name within the limit", () => {
    expect(copyName(role("개발자"), ROLES)).toBe("내 개발자");
    expect(copyName(role("개발자"), [...ROLES, card(7, "내 개발자")])).toBe("내 개발자 2");
    expect([...copyName(role("가".repeat(20)), ROLES)].length).toBeLessThanOrEqual(20);
  });
  it("copies a role's texts and recommended skills", () => {
    expect(copyOf(role("QA", { recommended_skills: [4] }), ROLES)).toEqual({
      name: "내 QA",
      emoji: "💻",
      persona: "QA persona",
      routine: "QA routine",
      skills: [4],
    });
  });
});

describe("formAsCard", () => {
  const form = { role: "", role_emoji: "📣", persona: "p", routine: "r" };
  it("edits the form's own card", () => {
    expect(formAsCard({ ...form, role: "마케터" }, [1], ROLES)).toEqual({
      card: ROLES[2],
      initial: { name: "마케터", emoji: "📣", persona: "p", routine: "r", skills: [1] },
    });
  });
  it("makes a new card from a built-in role under a free name, or from a role no longer listed", () => {
    expect(formAsCard({ ...form, role: "QA" }, [], ROLES)).toMatchObject({ card: null, initial: { name: "내 QA" } });
    expect(formAsCard({ ...form, role: "우주비행사" }, [], ROLES).initial.name).toBe("우주비행사");
    expect(formAsCard({ ...form, role: "가".repeat(30) }, [], ROLES).initial.name).toBe(""); // too long: owner names it
  });
});

describe("drafts", () => {
  it("asks before replacing written text, and keeps the typed name", () => {
    const empty = { persona: " ", routine: "", emoji: "", skills: [] };
    expect(draftOverwrites(empty)).toBe(false);
    expect(draftOverwrites({ ...empty, routine: "점검" })).toBe(true);
    expect(draftOverwrites({ ...empty, emoji: "📣" })).toBe(true);
    expect(draftOverwrites({ ...empty, skills: [1] })).toBe(true);
    const form = { name: "마케터", emoji: "", persona: "", routine: "", skills: [1] };
    expect(applyDraft(form, { emoji: "📣", persona: "p", routine: "r", skills: [3] })).toEqual({
      name: "마케터",
      emoji: "📣",
      persona: "p",
      routine: "r",
      skills: [3],
    });
  });
});

describe("emojiProblem", () => {
  it("counts code points like the server", () => {
    expect(emojiProblem("👨‍👩‍👧‍👦")).toBeNull(); // 7 code points, 11 UTF-16 units
    expect(emojiProblem("")).toBeNull();
    expect(emojiProblem("📣 📣")).toMatch("공백");
    expect(emojiProblem("123456789")).toMatch("8글자");
  });
});
