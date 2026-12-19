import { describe, expect, it } from "vitest";
import type { AiWorkflowDraft } from "../types";
import { MAX_GOAL, goalProblem, pictureOf } from "./aiDraft";

describe("✨ AI draft", () => {
  it("becomes the editor's picture with only its own fields", () => {
    const d = {
      title: "소개 글",
      nodes: [{ id: "n1", employee_id: 3, prompt: "써 줘", confirm: true, x: 40, y: 40, extra: "x" }],
      edges: [{ source: "n1", target: "n2", more: 1 }],
      blanks: ["주제"],
      advice: "검토자가 있으면 좋아요.",
    } as unknown as AiWorkflowDraft;
    expect(pictureOf(d)).toEqual({
      title: "소개 글",
      nodes: [{ id: "n1", employee_id: 3, prompt: "써 줘", confirm: true, x: 40, y: 40 }],
      edges: [{ source: "n1", target: "n2" }],
    });
  });

  it("needs employees and a one-line goal", () => {
    expect(goalProblem("글", 0)).toMatch("채용");
    expect(goalProblem("  ", 2)).toMatch("한 줄");
    expect(goalProblem("가".repeat(MAX_GOAL + 1), 2)).toMatch(`${MAX_GOAL}자`);
    expect(goalProblem(" 소개 글 ", 2)).toBeNull();
  });
});
