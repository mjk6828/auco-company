import type { AiWorkflowDraft, WorkflowDraft } from "../types";
import { MAX_TITLE } from "./graph";

export const MAX_GOAL = 200;

/** ✨ the answer as the editor's starting picture: only the picture's own fields (the rest is for the banner). */
export function pictureOf(d: AiWorkflowDraft): WorkflowDraft {
  return {
    title: d.title.slice(0, MAX_TITLE),
    nodes: d.nodes.map(({ id, employee_id, prompt, confirm, x, y }) => ({ id, employee_id, prompt, confirm, x, y })),
    edges: d.edges.map(({ source, target }) => ({ source, target })),
  };
}

/** Why ✨ 그리기 can't be pressed yet (null: it can). */
export function goalProblem(goal: string, employees: number): string | null {
  if (employees === 0) return "먼저 직원을 채용해 주세요. 초안은 이 사무실 직원으로만 그려요.";
  const g = goal.trim();
  if (!g) return "어떤 일을 흘려보낼지 한 줄로 적어 주세요.";
  if (g.length > MAX_GOAL) return `하고 싶은 일은 ${MAX_GOAL}자까지 적을 수 있어요.`;
  return null;
}
