import { describe, expect, it } from "vitest";
import type { Skill } from "../types";
import {
  MAX_SKILLS_PER_EMPLOYEE,
  revealHidden,
  skillsToSend,
  applySkill,
  formatSize,
  mergeSnapshot,
  recommendedFor,
  splitStripped,
  toggleSkill,
} from "./library";

const skill = (id: number, over: Partial<Skill> = {}): Skill => ({
  id,
  slug: `s${id}`,
  name: `s${id}`,
  description: "",
  source_kind: "local",
  source_location: "",
  source_ref: "",
  status: "active",
  has_scripts: false,
  stripped_keys: [],
  content_hash: "h",
  update: null,
  created_at: null,
  updated_at: null,
  ...over,
});

describe("splitStripped", () => {
  it("puts settings that change what claude may do first", () => {
    const { risky, other } = splitStripped(["type", "allowed-tools", "hooks (두 번째)", "!`명령`", "scenarios"]);
    expect(risky.map((r) => r.key)).toEqual(["allowed-tools", "hooks (두 번째)", "!`명령`"]);
    expect(other).toEqual(["type", "scenarios"]);
  });
});

describe("recommendedFor", () => {
  it("suggests the role's recommended skills that are usable", () => {
    const list = [
      skill(1, { slug: "prd-development" }),
      skill(2, { slug: "user-story", status: "pending" }),
      skill(3, { slug: "x", name: "Problem Statement" }),
      skill(4, { slug: "storyboard" }),
    ];
    expect(recommendedFor([3, 1, 2, 9], list).map((s) => s.id)).toEqual([1, 3]); // library order, usable only
    expect(recommendedFor([], list)).toEqual([]);
  });
});

describe("toggleSkill", () => {
  it("adds and removes, never past the limit", () => {
    expect(toggleSkill([1], 2)).toEqual([1, 2]);
    expect(toggleSkill([1, 2], 1)).toEqual([2]);
    const full = Array.from({ length: MAX_SKILLS_PER_EMPLOYEE }, (_, i) => i);
    expect(toggleSkill(full, 99)).toEqual(full);
  });
});

describe("applySkill / mergeSnapshot", () => {
  it("replaces in place or appends", () => {
    const list = [skill(1), skill(2)];
    expect(applySkill(list, skill(2, { status: "disabled" }))[1].status).toBe("disabled");
    expect(applySkill(list, skill(3)).map((s) => s.id)).toEqual([1, 2, 3]);
  });
  it("keeps live changes made during the first load and drops removed skills", () => {
    const merged = mergeSnapshot([skill(1), skill(2)], [skill(1, { status: "disabled" }), skill(3)], new Set([2]));
    expect(merged.map((s) => [s.id, s.status])).toEqual([
      [1, "disabled"],
      [3, "active"],
    ]);
  });
});

it("formats sizes", () => {
  expect(formatSize(10)).toBe("10B");
  expect(formatSize(2048)).toBe("2.0KB");
  expect(formatSize(3 * 1024 * 1024)).toBe("3.0MB");
});

describe("revealHidden", () => {
  it("shows invisible and direction characters", () => {
    const r = revealHidden("a\u200Bb\u202Ec\u{E0041}");
    expect(r.hidden).toBe(3);
    expect(r.text).toBe("a⟦U+200B⟧b⟦U+202E⟧c⟦U+E0041⟧");
    expect(revealHidden("평범한 글").hidden).toBe(0);
  });
});

describe("skillsToSend", () => {
  const lib = [skill(1), skill(2), skill(3, { status: "disabled" })];
  it("applies the form's changes to the latest list", () => {
    // another tab took 2 off meanwhile: renaming must not put it back
    expect(skillsToSend([1], new Set([3]), new Set(), lib, false)).toEqual([1, 3]);
    expect(skillsToSend([1, 2], new Set(), new Set([1]), lib, false)).toEqual([2]);
  });
  it("drops deleted skills, and off ones for a new hire", () => {
    expect(skillsToSend([], new Set([1, 3, 9]), new Set(), lib, true)).toEqual([1]);
    expect(skillsToSend([3, 9], new Set(), new Set(), lib, false)).toEqual([3]);
    expect(skillsToSend([9], new Set(), new Set(), null, false)).toEqual([9]);
  });
});

it("marks unreadable settings as a warning", () => {
  expect(splitStripped(["(알 수 없는 설정)"]).risky).toHaveLength(1);
});
