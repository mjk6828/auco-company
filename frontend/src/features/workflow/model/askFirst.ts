import type { AskedQuestion, Because, GivenAnswer, WorkflowDraft } from "../types";
import { blanksOf } from "./graph";
import { orderOf } from "./steps";

/** 🙋 먼저 물어보고 짜기: the owner's picks as answers. Checked again by the backend (work/domain/recipe_questions.py). */
export const MAX_ANSWER = 200;

/** One of the buttons (its place), ✏️ 직접 적기, or 잘 모르겠어요. */
export type Pick = { kind: "option"; index: number } | { kind: "own"; text: string } | { kind: "skip" };
/** By the question's kind (each kind is asked once). No pick is the same as 잘 모르겠어요. */
export type Picks = Record<string, Pick>;

/** What goes back with the goal: only what the owner really answered. */
export function answersOf(questions: AskedQuestion[], picks: Picks): GivenAnswer[] {
  const out: GivenAnswer[] = [];
  for (const q of questions) {
    const p = picks[q.kind];
    if (p?.kind === "option" && q.options[p.index]) {
      const { value, label } = q.options[p.index];
      out.push({ kind: q.kind, value, ask: q.ask, text: label });
    } else if (p?.kind === "own" && p.text.trim()) out.push({ kind: q.kind, value: "other", ask: q.ask, text: p.text.trim() });
  }
  return out;
}

/** Why ✨ 짜 주세요 can't be pressed yet (null: it can; leaving questions open is fine). */
export function answersProblem(questions: AskedQuestion[], picks: Picks): string | null {
  for (const q of questions) {
    const p = picks[q.kind];
    if (p?.kind !== "own") continue;
    if (!p.text.trim()) return "직접 적기를 고른 질문에 답을 적어 주세요.";
    if (Array.from(p.text.trim()).length > MAX_ANSWER) return `답은 ${MAX_ANSWER}자까지 적을 수 있어요.`;
  }
  return null;
}

/** "제가 붙여넣어요" picked: only then the owner is asked whether it is a long text (📄 긴 칸). */
export function pastes(questions: AskedQuestion[], picks: Picks): boolean {
  return answersOf(questions, picks).some((a) => a.kind === "source" && a.value === "paste");
}

export interface BecauseLine {
  kind: string;
  answer: string;
  /** "2단계 · 보리" */
  step: string;
  /** Agent output: text only. */
  text: string;
}

/** "이렇게 반영했어요": each answer next to the step that shows it. Only while that step is as the draft made it: once it
 * is changed (by hand or 💬) or gone, the line may not be true any more. */
export function becauseLines(
  because: Because[],
  answers: GivenAnswer[],
  drafted: WorkflowDraft,
  draft: WorkflowDraft,
  nameOf: (employeeId: number | null) => string,
): BecauseLine[] {
  const order = orderOf(draft.nodes, draft.edges);
  return because.flatMap((b) => {
    const node = draft.nodes.find((n) => n.id === b.node_id);
    const was = drafted.nodes.find((n) => n.id === b.node_id);
    const answer = answers.find((a) => a.kind === b.kind);
    if (!node || !was || !answer || was.prompt !== node.prompt || was.employee_id !== node.employee_id) return [];
    return [{ kind: b.kind, answer: answer.text, step: `${order.indexOf(node.id) + 1}단계 · ${nameOf(node.employee_id)}`, text: b.text }];
  });
}

/** 📄 the owner said the pasted text is long, but the draft made no 긴 칸: what to do about it (null: nothing). */
export function longNote(longAsked: boolean, drafted: WorkflowDraft, draft: WorkflowDraft): string | null {
  const has = (d: WorkflowDraft) => Object.values(d.fields ?? {}).some((f) => f.long);
  if (!longAsked || has(drafted) || has(draft)) return null;
  return blanksOf(draft).length > 0
    ? "📄 긴 글을 넣을 칸을 정하지 못했어요. 📋 레시피 카드의 채울 칸에서 긴 칸을 켜 주세요."
    : "📄 긴 글을 넣을 칸이 없어요. 단계 지시에 {자료} 같은 칸을 넣고, 📋 레시피 카드에서 긴 칸을 켜 주세요.";
}
