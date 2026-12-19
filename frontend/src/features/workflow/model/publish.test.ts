import { describe, expect, it } from "vitest";
import type { Publication } from "../types";
import {
  autoSuggestion,
  branchFor,
  canOfferPublish,
  publishBody,
  publishProblem,
  publishStatusOf,
  runPublication,
  safePrUrl,
  stageLabel,
  targetLost,
} from "./publish";

const target = { kind: "github_pr" as const, branch_blank: "이름" };

describe("branchFor", () => {
  it("makes auco/<value> from a good value", () => {
    expect(branchFor("fix-login")).toEqual({ branch: "auco/fix-login", problem: null });
    expect(branchFor(" a1 ").branch).toBe("auco/a1");
    expect(branchFor("x").branch).toBe("auco/x");
    expect(branchFor("a".repeat(30)).branch).toBe(`auco/${"a".repeat(30)}`);
  });
  it("refuses what the backend refuses", () => {
    for (const bad of ["", "  ", "Fix", "fix_login", "-fix", "fix-", "fix--login", "a".repeat(31), "한글", "a/b", "a b"])
      expect(branchFor(bad).branch, bad).toBeNull();
    expect(branchFor("").problem).toContain("비어");
    expect(branchFor("Fix").problem).toContain("영문 소문자");
  });
});

describe("safePrUrl", () => {
  it("links only a github.com pull request", () => {
    expect(safePrUrl("https://github.com/me/app/pull/12")).toBe("https://github.com/me/app/pull/12");
    expect(safePrUrl("http://github.com/me/app/pull/12")).toBeNull();
    expect(safePrUrl("https://github.com.evil.io/me/app/pull/1")).toBeNull();
    expect(safePrUrl("https://github.com/me/app/pull/1?x=<script>")).toBeNull();
    expect(safePrUrl("javascript:alert(1)")).toBeNull();
    expect(safePrUrl(null)).toBeNull();
    expect(safePrUrl(3)).toBeNull();
  });
});

describe("canOfferPublish", () => {
  const wf = { id: 7, publish_stage: "confirm" as const, publish_to: target };
  it("offers 올리기 on a finished run of a recipe that goes somewhere", () => {
    expect(canOfferPublish({ status: "done", workflow_id: 7 }, wf)).toBe(true);
    expect(canOfferPublish({ status: "done", workflow_id: 7 }, { ...wf, publish_stage: "auto" })).toBe(true);
  });
  it("not before it is done, for another recipe, without a target, or at 발행 직전까지", () => {
    expect(canOfferPublish({ status: "running", workflow_id: 7 }, wf)).toBe(false);
    expect(canOfferPublish({ status: "done", workflow_id: 8 }, wf)).toBe(false);
    expect(canOfferPublish({ status: "done", workflow_id: 7 }, { ...wf, publish_to: null })).toBe(false);
    expect(canOfferPublish({ status: "done", workflow_id: 7 }, { ...wf, publish_stage: "ready" })).toBe(false);
    expect(canOfferPublish({ status: "done", workflow_id: 7 }, null)).toBe(false);
  });
});

describe("editor settings", () => {
  it("needs a target for 확인 후 올리기", () => {
    expect(publishProblem({ publish_stage: "confirm", publish_to: null })).toContain("칸");
    expect(publishProblem({ publish_stage: "confirm", publish_to: target })).toBeNull();
    expect(publishProblem({ publish_stage: "ready", publish_to: null })).toBeNull();
    expect(publishProblem({})).toBeNull();
  });
  it("drops a target whose blank is gone", () => {
    expect(targetLost({ publish_to: target }, ["이름"])).toBe(false);
    expect(targetLost({ publish_to: target }, ["주제"])).toBe(true);
    expect(targetLost({ publish_to: null }, [])).toBe(false);
    expect(publishBody({ publish_stage: "auto", publish_to: target }, [])).toEqual({ publish_stage: "ready", publish_to: null });
    expect(publishBody({ publish_stage: "auto", publish_to: target }, ["이름"])).toEqual({ publish_to: target });
    expect(publishBody({ publish_stage: "confirm", publish_to: target }, ["이름"])).toEqual({ publish_stage: "confirm", publish_to: target });
    expect(publishBody({}, [])).toEqual({});
  });
});

describe("labels and record", () => {
  it("labels stages and statuses", () => {
    expect(stageLabel("confirm")).toBe("확인 후 올리기");
    expect(stageLabel("auto")).toContain("🤖");
    expect(stageLabel("weird")).toBe("발행 직전까지");
    expect(publishStatusOf("published").emoji).toBe("✅");
    expect(publishStatusOf("unsure").emoji).toBe("⚠️");
    expect(publishStatusOf("failed").emoji).toBe("❌");
    expect(publishStatusOf("??").emoji).toBe("❌");
    expect(autoSuggestion(5)).toBe("🤖 최근 5번 모두 👍이고 올렸어요. 다음부터 자동으로 올릴까요?");
  });
  it("finds a run's latest try (newest first)", () => {
    const p = (id: number, run_id: number): Publication => ({
      id, run_id, workflow_id: 7, kind: "github_pr", repo: "me/app", branch: "auco/x", title: "t",
      status: "failed", url: null, reason: "", auto: false, created_at: null,
    });
    expect(runPublication([p(3, 2), p(2, 1), p(1, 2)], 2)?.id).toBe(3);
    expect(runPublication([p(1, 1)], 2)).toBeUndefined();
  });
});
