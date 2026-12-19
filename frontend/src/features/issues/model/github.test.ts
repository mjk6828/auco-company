import { describe, expect, it } from "vitest";
import { MAX_IMPORT, canRefresh, closedOnGitHub, githubBadge, githubHref, togglePick } from "./github";

const gh = { repo: "o/r", number: 12, url: "https://github.com/o/r/issues/12", state: "open" as const, synced_at: null };

describe("🐙 github model", () => {
  it("opens only github.com issue pages", () => {
    expect(githubHref(gh.url)).toBe(gh.url);
    for (const bad of [
      "javascript:alert(1)",
      "https://github.com.evil.com/o/r/issues/1",
      "https://github.com/o/r/pull/1",
      "http://github.com/o/r/issues/1",
      "https://github.com/o/r/issues/1#x",
      "",
      null,
      undefined,
    ]) {
      expect(githubHref(bad)).toBeNull();
    }
  });

  it("badges and closed state only for imported issues", () => {
    expect(githubBadge({ github: gh })).toBe("🐙 #12");
    expect(githubBadge({ github: null })).toBeNull();
    expect(githubBadge({})).toBeNull();
    expect(closedOnGitHub({ github: { ...gh, state: "closed" } })).toBe(true);
    expect(closedOnGitHub({ github: gh })).toBe(false);
  });

  it("refresh is offered for linked issues that are not finished", () => {
    expect(canRefresh({ github: gh, status: "open" })).toBe(true);
    expect(canRefresh({ github: gh, status: "meeting" })).toBe(true);
    expect(canRefresh({ github: gh, status: "done" })).toBe(false);
    expect(canRefresh({ github: null, status: "open" })).toBe(false);
  });

  it("picks at most MAX_IMPORT", () => {
    let picked: number[] = [];
    for (let n = 1; n <= MAX_IMPORT + 3; n++) picked = togglePick(picked, n);
    expect(picked).toHaveLength(MAX_IMPORT);
    expect(togglePick(picked, 1)).not.toContain(1);
  });
});
