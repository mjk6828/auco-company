import { describe, expect, it } from "vitest";
import type { Skill } from "../types";
import {
  MAX_SKILLS_PER_EMPLOYEE,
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
  it("suggests matching usable skills for a role", () => {
    const list = [
      skill(1, { slug: "prd-development" }),
      skill(2, { slug: "user-story", status: "pending" }),
      skill(3, { slug: "x", name: "Problem Statement" }),
      skill(4, { slug: "storyboard" }),
    ];
    expect(recommendedFor("기획자", list).map((s) => s.id)).toEqual([1, 3]);
    expect(recommendedFor("개발자", list)).toEqual([]);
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
