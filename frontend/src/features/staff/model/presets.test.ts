import { describe, expect, it } from "vitest";
import { HAIR_STYLES, HAIRS, SHIRTS, SKINS, randomLook } from "./presets";

const HEX = /^#[0-9A-Fa-f]{6}$/;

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
