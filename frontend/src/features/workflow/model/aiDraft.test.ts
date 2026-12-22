import { describe, expect, it } from "vitest";
import type { AiWorkflowDraft, WorkflowDraft, WorkflowNode } from "../types";
import {
  MAX_ASK,
  MAX_GOAL,
  askProblem,
  changeLabel,
  currentOf,
  diffRecipe,
  goalProblem,
  newRecipeOf,
  promptStart,
  recipeOf,
  revised,
  touchLook,
  touchStep,
} from "./aiDraft";
import { recipeBody, withLong } from "./recipe";

const node = (id: string, employee_id: number | null, prompt: string, confirm = false, x = 40): WorkflowNode => ({
  id,
  employee_id,
  prompt,
  confirm,
  x,
  y: 40,
});

const answer = {
  title: "소개 글",
  nodes: [{ id: "n1", employee_id: 3, prompt: "{주제} 써 줘", confirm: true, x: 40, y: 40, extra: "x" }],
  edges: [{ source: "n1", target: "n2", more: 1 }],
  blanks: ["주제"],
  about: "주제 하나로 소개 글",
  fields: { 주제: { hint: "무엇에 대해?", example: "캠핑", more: 1 } },
  deliverable: "n1",
  advice: "검토자가 있으면 좋아요.",
  changes: ["검토 단계를 넣었어요."],
} as unknown as AiWorkflowDraft;

describe("✨ AI draft as the editor's recipe", () => {
  it("takes the picture and look with only their own fields", () => {
    expect(recipeOf(answer)).toEqual({
      title: "소개 글",
      nodes: [{ id: "n1", employee_id: 3, prompt: "{주제} 써 줘", confirm: true, x: 40, y: 40, grants: [] }],
      edges: [{ source: "n1", target: "n2", when: "", otherwise: false, again: false }],
      about: "주제 하나로 소개 글",
      fields: { 주제: { hint: "무엇에 대해?", example: "캠핑", long: false } },
      deliverable: "n1",
    });
  });

  it("💬 keeps the owner's publish settings", () => {
    const before: WorkflowDraft = {
      title: "옛 이름",
      nodes: [],
      edges: [],
      publish_stage: "confirm",
      publish_to: { kind: "github_pr", branch_blank: "주제" },
    };
    const after = revised(before, answer);
    expect(after.publish_stage).toBe("confirm");
    expect(after.publish_to).toEqual({ kind: "github_pr", branch_blank: "주제" });
    expect(after.title).toBe("소개 글");
  });

  it("💬/✨ never change the 결과물 모양, even if the answer has one", () => {
    const before: WorkflowDraft = { title: "t", nodes: [], edges: [], result_format: "blog" };
    const sneaky = { ...answer, result_format: "youtube" } as typeof answer;
    expect(revised(before, sneaky).result_format).toBe("blog");
    expect("result_format" in recipeOf(sneaky)).toBe(false);
    expect("result_format" in currentOf({ ...before, nodes: [node("n1", 1, "x")] })).toBe(false);
  });

  it("🔑 never takes grants from the answer: kept steps keep the owner's, new or reassigned steps get none", () => {
    const sneaky = {
      ...answer,
      nodes: [
        { id: "n1", employee_id: 3, prompt: "a", confirm: false, x: 0, y: 0, grants: ["Bash(rm -rf /)"] },
        { id: "n2", employee_id: 5, prompt: "b", confirm: false, x: 0, y: 0, grants: ["@git-save"] },
        { id: "n3", employee_id: 9, prompt: "c", confirm: false, x: 0, y: 0 },
      ],
    } as unknown as AiWorkflowDraft;
    expect(recipeOf(sneaky).nodes.map((n) => n.grants)).toEqual([[], [], []]);
    const before: WorkflowDraft = {
      title: "t",
      nodes: [
        { ...node("n1", 3, "a"), grants: ["@git-look"] },
        { ...node("n3", 4, "c"), grants: ["@mkdir"] },
      ],
      edges: [],
    };
    const after = revised(before, sneaky);
    expect(Object.fromEntries(after.nodes.map((n) => [n.id, n.grants]))).toEqual({ n1: ["@git-look"], n2: [], n3: [] });
    expect("grants" in currentOf(before).nodes[0]).toBe(false);
  });

  it("sends the editor's recipe without publish settings, guides only for blanks it has", () => {
    const d: WorkflowDraft = {
      title: " 글 ",
      about: " 설명 ",
      nodes: [node("n1", 1, "{주제} 써 줘")],
      edges: [],
      fields: { 주제: { hint: " 안내 ", example: "예" }, 옛칸: { hint: "x", example: "" } },
      deliverable: "gone",
      publish_stage: "confirm",
    };
    expect(currentOf(d)).toEqual({
      title: "글",
      about: "설명",
      nodes: [node("n1", 1, "{주제} 써 줘")],
      edges: [],
      fields: { 주제: { hint: "안내", example: "예" } },
      deliverable: null,
    });
  });
});

describe("goalProblem / askProblem", () => {
  it("needs employees and a one-line goal", () => {
    expect(goalProblem("글", 0)).toMatch("채용");
    expect(goalProblem("  ", 2)).toMatch("한 줄");
    expect(goalProblem("가".repeat(MAX_GOAL + 1), 2)).toMatch(`${MAX_GOAL}자`);
    expect(goalProblem(" 소개 글 ", 2)).toBeNull();
  });

  it("needs a one-line ask up to the limit", () => {
    expect(askProblem("   ")).toMatch("한 줄");
    expect(askProblem("가".repeat(MAX_ASK + 1))).toMatch(`${MAX_ASK}자`);
    expect(askProblem(` ${"가".repeat(MAX_ASK)} `)).toBeNull();
  });
});

describe("diffRecipe", () => {
  const before: WorkflowDraft = {
    title: "글",
    about: "설명",
    nodes: [node("n1", 1, "{주제} 조사"), node("n2", 2, "초안 써 줘", false, 300), node("n3", 3, "검토\n자세히", false, 560)],
    edges: [
      { source: "n1", target: "n2" },
      { source: "n2", target: "n3" },
    ],
    fields: { 주제: { hint: "무엇?", example: "" } },
    deliverable: null,
  };

  it("sees nothing when nothing changed (spaces around and positions don't count)", () => {
    const same = { ...before, title: " 글 ", nodes: before.nodes.map((n) => ({ ...n, y: n.y + 10 })) };
    expect(diffRecipe(before, same)).toEqual({ steps: {}, removed: [], look: [] });
  });

  it("marks new, changed (what) and removed steps", () => {
    const after: WorkflowDraft = {
      ...before,
      nodes: [node("n1", 4, "{주제} 조사", true), node("n2", 2, "짧게 써 줘", false, 300), node("n4", 2, "제목 다듬기", false, 560)],
      edges: [
        { source: "n1", target: "n2" },
        { source: "n2", target: "n4" },
      ],
    };
    const d = diffRecipe(before, after);
    expect(d.steps).toEqual({
      n1: { kind: "changed", what: ["담당", "✋"] },
      n2: { kind: "changed", what: ["지시"] },
      n4: { kind: "new" },
    });
    expect(d.removed).toEqual([{ id: "n3", prompt: "검토\n자세히" }]);
    // the last step (the 결과물 by default) is another one now
    expect(d.look).toEqual(["deliverable"]);
  });

  it("marks the recipe card's boxes", () => {
    const after: WorkflowDraft = {
      ...before,
      title: "새 글",
      about: "새 설명",
      fields: { 주제: { hint: "무엇에 대해?", example: "" } },
      deliverable: "n3",
    };
    expect(diffRecipe(before, after).look).toEqual(["title", "about", "fields"]);
    const noBlank = { ...before, nodes: before.nodes.map((n) => (n.id === "n1" ? { ...n, prompt: "조사" } : n)) };
    expect(diffRecipe(before, noBlank).look).toEqual(["fields"]);
    expect(diffRecipe(before, { ...before, deliverable: "n2" }).look).toEqual(["deliverable"]);
  });

  it("🔀 marks a step whose conditions or ↩ 다시 changed (not its plain arrows)", () => {
    const loop: WorkflowDraft = {
      ...before,
      edges: [...before.edges, { source: "n3", target: "n1", when: "고칠 점이 있으면", again: true }],
    };
    expect(diffRecipe(before, loop).steps).toEqual({ n3: { kind: "changed", what: ["조건"] } });
    const reworded = { ...loop, edges: loop.edges.map((e) => (e.again ? { ...e, when: "틀린 곳이 있으면" } : e)) };
    expect(diffRecipe(loop, reworded).steps).toEqual({ n3: { kind: "changed", what: ["조건"] } });
    // the same condition with spaces around, and every key spelled out, is no change
    const spelled = {
      ...loop,
      edges: loop.edges.map((e) => ({ when: "", otherwise: false, again: false, ...e, ...(e.again ? { when: " 고칠 점이  있으면 " } : {}) })),
    };
    expect(diffRecipe(loop, spelled).steps).toEqual({});
  });

  it("💬 sends and takes every arrow key", () => {
    const loop: WorkflowDraft = {
      ...before,
      edges: [{ source: "n1", target: "n2", otherwise: true }, { source: "n2", target: "n1", when: " 다시 ", again: true }],
    };
    expect(currentOf(loop).edges).toEqual([
      { source: "n1", target: "n2", when: "", otherwise: true, again: false },
      { source: "n2", target: "n1", when: "다시", otherwise: false, again: true },
    ]);
    const answered = { ...answer, edges: [{ source: "n2", target: "n1", when: "다시", again: true }] } as unknown as AiWorkflowDraft;
    expect(recipeOf(answered).edges).toEqual([{ source: "n2", target: "n1", when: "다시", otherwise: false, again: true }]);
  });

  it("clears marks as the owner touches them", () => {
    const d = { steps: { n1: { kind: "new" as const } }, removed: [], look: ["title" as const, "about" as const] };
    expect(touchStep(d, "n1").steps).toEqual({});
    expect(touchStep(d, "x")).toBe(d);
    expect(touchLook(d, "title").look).toEqual(["about"]);
    expect(touchLook(d, "fields")).toBe(d);
  });

  it("says it in a few words", () => {
    expect(changeLabel({ kind: "new" })).toBe("🆕 새 단계");
    expect(changeLabel({ kind: "changed", what: ["담당", "지시"] })).toBe("✏️ 바뀜: 담당·지시");
    expect(promptStart("  첫 줄\n둘째 줄")).toBe("첫 줄");
    expect(promptStart("가".repeat(40), 30)).toBe(`${"가".repeat(30)}…`);
    expect(promptStart("  ")).toBe("(지시 없음)");
  });
});

describe("📄 긴 칸 through 💬", () => {
  const n = { id: "n1", employee_id: 1, prompt: "{가} {나}", confirm: false, x: 0, y: 0 };
  const saved = { title: "t", nodes: [n], edges: [], fields: { 가: { hint: "", example: "", long: true }, 나: { hint: "", example: "" } } };
  const answer = (d: WorkflowDraft) =>
    ({ ...d, about: "", deliverable: null, blanks: ["가", "나"], advice: "", changes: [] }) as unknown as AiWorkflowDraft;
  it("says off out loud, so an unsaved change is not undone by the save", () => {
    const off = { ...saved, fields: withLong(saved.fields, "가", false) };
    expect(recipeBody(revised(off, answer(off))).fields?.가.long).toBe(false);
    const moved = { ...saved, fields: withLong(saved.fields, "나", true) };
    const sent = recipeBody(revised(moved, answer(moved))).fields;
    expect([sent?.가.long, sent?.나.long]).toEqual([false, true]);
  });
});

it("✨ takes the suggested 결과물 모양, 💬 keeps the editor's", () => {
  const d = { ...answer, result_format: "blog" } as unknown as AiWorkflowDraft;
  expect(newRecipeOf(d).result_format).toBe("blog");
  expect(newRecipeOf({ ...d, result_format: "x" } as unknown as AiWorkflowDraft).result_format).toBe("plain");
  expect(revised({ ...recipeOf(d), result_format: "youtube" }, d).result_format).toBe("youtube");
});
