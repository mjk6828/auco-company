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

describe("🐙 github writes", () => {
  it("links only to github.com comments on issues", async () => {
    const { commentHref } = await import("./github");
    expect(commentHref("https://github.com/o/r/issues/3#issuecomment-12")).toBe("https://github.com/o/r/issues/3#issuecomment-12");
    expect(commentHref("https://github.com/o/r/issues/3")).toBe("https://github.com/o/r/issues/3");
    for (const bad of ["https://github.com/o/r/issues/3#x", "javascript:1", "https://evil/o/r/issues/3#issuecomment-1", null]) {
      expect(commentHref(bad)).toBeNull();
    }
  });

  it("drafts the report signed by the lead", async () => {
    const { reportDraft } = await import("./github");
    expect(reportDraft(" [완료] 끝\n", "쿠키")).toBe("[완료] 끝\n\n— auco-company 👑 팀장 쿠키의 최종 보고");
    expect(reportDraft("보고")).toContain("👑 팀장의 최종 보고");
  });

  it("posts after a report, closes after finishing", async () => {
    const { canPostReport, canCloseOnGitHub } = await import("./github");
    expect(canPostReport({ github: gh, status: "review", report: "r" })).toBe(true);
    expect(canPostReport({ github: gh, status: "review", report: null })).toBe(false);
    expect(canPostReport({ github: null, status: "review", report: "r" })).toBe(false);
    expect(canPostReport({ github: gh, status: "in_progress", report: "r" })).toBe(false);
    expect(canCloseOnGitHub({ github: gh, status: "done" })).toBe(true);
    expect(canCloseOnGitHub({ github: { ...gh, state: "closed" }, status: "done" })).toBe(false);
    expect(canCloseOnGitHub({ github: gh, status: "review" })).toBe(false);
  });
});
