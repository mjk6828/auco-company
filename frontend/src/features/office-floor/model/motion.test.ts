import { describe, expect, it } from "vitest";
import { lessMotion, parseChoice } from "./motion";

describe("less motion", () => {
  it("follows the OS setting until the owner chooses", () => {
    expect(lessMotion(null, true)).toBe(true);
    expect(lessMotion(null, false)).toBe(false);
  });
  it("lets the owner's choice win either way", () => {
    expect(lessMotion("full", true)).toBe(false);
    expect(lessMotion("less", false)).toBe(true);
  });
  it("ignores anything else stored", () => {
    expect(parseChoice("less")).toBe("less");
    expect(parseChoice("full")).toBe("full");
    expect(parseChoice("yes")).toBeNull();
    expect(parseChoice(null)).toBeNull();
  });
});
