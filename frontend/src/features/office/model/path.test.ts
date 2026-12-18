import { describe, expect, it } from "vitest";
import { crumbs } from "./path";

describe("crumbs", () => {
  it("splits an absolute path into clickable steps", () => {
    expect(crumbs("/Users/me/app")).toEqual([
      ["/", "/"],
      ["Users", "/Users"],
      ["me", "/Users/me"],
      ["app", "/Users/me/app"],
    ]);
  });
  it("handles the root and trailing or doubled slashes", () => {
    expect(crumbs("/")).toEqual([["/", "/"]]);
    expect(crumbs("/a//b/")).toEqual([["/", "/"], ["a", "/a"], ["b", "/a/b"]]);
  });
  it("leaves a non-absolute path as one step", () => {
    expect(crumbs("C:\\work")).toEqual([["C:\\work", "C:\\work"]]);
  });
});
