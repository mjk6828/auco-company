import { describe, expect, it } from "vitest";
import { HAIR_STYLES, HAIRS, ROLE_PRESETS, SHIRTS, SKINS, randomLook, roleEmoji } from "./presets";

const HEX = /^#[0-9A-Fa-f]{6}$/;

describe("role presets", () => {
  it("gives every role an emoji, a persona and a routine within the backend limit", () => {
    for (const r of ROLE_PRESETS) {
      expect(r.emoji && r.persona.trim() && r.routine.trim()).toBeTruthy();
      expect(r.routine.length).toBeLessThanOrEqual(4000); // backend MAX_ROUTINE
    }
    expect(new Set(ROLE_PRESETS.map((r) => r.role)).size).toBe(ROLE_PRESETS.length);
  });
  it("falls back to a generic emoji for custom roles", () => {
    expect(roleEmoji("QA")).toBe("🔍");
    expect(roleEmoji("우주비행사")).toBe("🧑‍💼");
  });
});

describe("randomLook", () => {
  it("only uses colours and styles the backend accepts", () => {
    for (const c of [...SKINS, ...HAIRS, ...SHIRTS]) expect(c).toMatch(HEX);
    for (let i = 0; i < 50; i++) {
      const l = randomLook();
      expect([l.skin, l.hair, l.shirt].every((c) => HEX.test(c))).toBe(true);
      expect(HAIR_STYLES).toContain(l.hair_style);
    }
    expect(Math.max(...HAIR_STYLES)).toBeLessThanOrEqual(3); // backend AvatarLook: 0~3
  });
});
