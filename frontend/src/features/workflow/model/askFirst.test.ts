import { describe, expect, it } from "vitest";
import type { AskedQuestion, WorkflowDraft } from "../types";
import { MAX_ANSWER, type Picks, answersOf, answersProblem, becauseLines, pastes } from "./askFirst";

const questions: AskedQuestion[] = [
  {
    kind: "source",
    ask: "재료는 어디서 오나요?",
    why: "칸을 만들어요",
    options: [
      { value: "paste", label: "붙여넣어요" },
      { value: "web", label: "찾아요" },
    ],
    suggested: 0,
  },
  { kind: "risk", ask: "틀리면 안 되는 것은?", why: "", options: [{ value: "facts", label: "숫자" }], suggested: null },
];

describe("answersOf", () => {
  it("sends only what was answered: a button as its value and label, own words as other", () => {
    expect(answersOf(questions, { source: { kind: "option", index: 0 }, risk: { kind: "own", text: " 가격 " } })).toEqual([
      { kind: "source", value: "paste", ask: "재료는 어디서 오나요?", text: "붙여넣어요" },
      { kind: "risk", value: "other", ask: "틀리면 안 되는 것은?", text: "가격" },
    ]);
  });
  it("leaves out open, skipped and impossible picks", () => {
    expect(answersOf(questions, {})).toEqual([]);
    expect(answersOf(questions, { source: { kind: "skip" }, risk: { kind: "option", index: 9 } })).toEqual([]);
  });
});

it("own words must be there and fit, counted as the server counts", () => {
  const own = (text: string): Picks => ({ risk: { kind: "own", text } });
  expect(answersProblem(questions, {})).toBeNull();
  expect(answersProblem(questions, own(" "))).toContain("적어 주세요");
  expect(answersProblem(questions, own("😀".repeat(MAX_ANSWER)))).toBeNull();
  expect(answersProblem(questions, own("가".repeat(MAX_ANSWER + 1)))).toContain(`${MAX_ANSWER}자`);
});

it("asks about a long text only when the owner pastes it in", () => {
  expect(pastes(questions, { source: { kind: "option", index: 0 } })).toBe(true);
  expect(pastes(questions, { source: { kind: "option", index: 1 } })).toBe(false);
  expect(pastes(questions, {})).toBe(false);
});

it("because lines follow the recipe as it is now", () => {
  const node = (id: string, employee_id: number) => ({ id, employee_id, prompt: "일", confirm: false, x: 0, y: 0 });
  const edge = { source: "n1", target: "n2", when: "", otherwise: false, again: false };
  const draft: WorkflowDraft = { title: "글", nodes: [node("n2", 2), node("n1", 1)], edges: [edge] };
  const because = [
    { kind: "risk", node_id: "n2", text: "숫자를 대조해요" },
    { kind: "source", node_id: "n9", text: "없는 단계" },
    { kind: "use", node_id: "n1", text: "묻지 않은 것" },
  ];
  const answers = answersOf(questions, { source: { kind: "option", index: 0 }, risk: { kind: "option", index: 0 } });
  expect(becauseLines(because, answers, draft, (id) => (id === 2 ? "보리" : "?"))).toEqual([
    { kind: "risk", answer: "숫자", step: "2단계 · 보리", text: "숫자를 대조해요" },
  ]);
});
