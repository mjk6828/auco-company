import { describe, expect, it } from "vitest";
import { NODE_H, NODE_W, canvasSize, curve, freeSpot, inPort, middle, outPort, snap } from "./geometry";

describe("geometry", () => {
  it("puts ports on the card's sides", () => {
    expect(outPort({ x: 10, y: 20 })).toEqual({ x: 10 + NODE_W, y: 20 + NODE_H / 2 });
    expect(inPort({ x: 10, y: 20 })).toEqual({ x: 10, y: 20 + NODE_H / 2 });
  });

  it("draws a curve and finds its middle", () => {
    expect(curve({ x: 0, y: 0 }, { x: 200, y: 100 })).toBe("M 0 0 C 100 0, 100 100, 200 100");
    expect(middle({ x: 0, y: 0 }, { x: 200, y: 100 })).toEqual({ x: 100, y: 50 });
    expect(curve({ x: 0, y: 0 }, { x: 10, y: 0 })).toBe("M 0 0 C 48 0, -38 0, 10 0"); // short: still bends
  });

  it("grows the canvas with its nodes", () => {
    expect(canvasSize([])).toEqual({ width: 1100, height: 640 });
    expect(canvasSize([{ x: 2000, y: 0 }]).width).toBe(2000 + NODE_W + 240);
  });

  it("snaps and finds a free spot", () => {
    expect(snap(23)).toBe(16);
    expect(freeSpot([])).toEqual({ x: 48, y: 160 });
    expect(freeSpot([{ x: 48, y: 160 }, { x: 48, y: 300 }])).toEqual({ x: 48 + NODE_W + 64, y: 160 });
  });
});
