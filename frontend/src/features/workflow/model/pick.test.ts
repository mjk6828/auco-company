import { describe, expect, it } from "vitest";
import type { WorkflowDraft, WorkflowNode } from "../types";
import { keepGrants } from "./grants";
import { pickedNames } from "./run";

const node = (id: string, over: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id,
  employee_id: 1,
  prompt: "일",
  confirm: false,
  x: 0,
  y: 0,
  ...over,
});
const draft = (...nodes: WorkflowNode[]): WorkflowDraft => ({ title: "t", nodes, edges: [] });

describe("🙋 끝나면 내가 고르기", () => {
  it("💬 답은 설정을 바꾸지 못하고, ✋을 뺀 단계에서만 함께 꺼진다", () => {
    const before = draft(node("a", { confirm: true, choose: true }), node("b", { confirm: true, choose: true }), node("c"));
    const after = keepGrants(before, draft(node("a", { confirm: true }), node("b"), node("c", { choose: true }), node("d", { choose: true })));
    expect(after.nodes.map((n) => n.choose)).toEqual([true, false, false, false]);
  });
});

describe("🙋 고른 것", () => {
  it("실행 목록에 이름만 보인다", () => {
    expect(pickedNames({})).toBe("");
    expect(pickedNames({ picks: { a: { name: "전세대출", own: false }, b: { name: "유가", own: true } } })).toBe("전세대출 · 유가");
  });
});
