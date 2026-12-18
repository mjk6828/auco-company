import { describe, expect, it } from "vitest";
import { DESK_COUNT, DESKS, H, LOUNGE, SEAT, W, randomLoungeSpot } from "./layout";

describe("floor layout", () => {
  it("has one desk per backend seat (MAX_DESKS = 8), all on the floor", () => {
    expect(DESK_COUNT).toBe(8);
    expect(DESKS).toHaveLength(DESK_COUNT);
    for (let d = 0; d < DESK_COUNT; d++) {
      const s = SEAT(d);
      expect(s.x).toBeGreaterThan(0);
      expect(s.x).toBeLessThan(W);
      expect(s.y).toBeGreaterThan(0);
      expect(s.y).toBeLessThan(H);
    }
  });
  it("puts lounge spots inside the lounge", () => {
    for (let i = 0; i < 50; i++) {
      const p = randomLoungeSpot();
      expect(p.x).toBeGreaterThanOrEqual(LOUNGE.x0);
      expect(p.x).toBeLessThanOrEqual(LOUNGE.x1);
      expect(p.y).toBeGreaterThanOrEqual(LOUNGE.y0);
      expect(p.y).toBeLessThanOrEqual(LOUNGE.y1);
    }
  });
});
