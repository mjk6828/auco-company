import { MAX_BLANK_VALUE, blanksIn, daysLabel, nodeOrder } from "@/features/workflow";
import type { KitDoc, KitDocNode, KitDocRecipe, KitDocRole } from "../types";

/** Limits checked again by the backend (kit/domain/kit_draft.py, staff, work/domain/workflow.py). */
export const MAX_GOAL = 300;
export const MAX_ROLE_NAME = 30;
export const MAX_ROLE_TITLE = 20; // the staff domain's role name: 20, no quotes
export const MAX_PERSONA = 1500;
export const MAX_PROMPT = 2500;
export const MAX_TITLE = 40;
export const MAX_ABOUT = 80;
export const MAX_HINT = 60;
export const MAX_EXAMPLE = 100;
export const MAX_INPUT = MAX_BLANK_VALUE;
/** The models a draft may pick (the backend's draft check). */
export const DRAFT_MODELS = ["haiku", "sonnet"];

/** A role title as the staff domain takes it: quotes would be refused at 만들기, so they never get in. */
export function roleTitle(text: string): string {
  return text.replace(/['"`]/g, "").slice(0, MAX_ROLE_TITLE);
}

/** What has to be written before 만들기 (null: nothing): an empty name, title or step would be refused. */
export function draftProblem(doc: KitDoc): string | null {
  for (const r of doc.roles) {
    if (!r.name.trim()) return "직원 이름을 모두 적어 주세요.";
    if (!r.role.trim()) return `${r.name}의 직무를 적어 주세요.`;
  }
  for (const recipe of doc.recipes) {
    if (!recipe.title.trim()) return "레시피 이름을 적어 주세요.";
    if (recipe.nodes.some((n) => !n.prompt.trim())) return "비어 있는 단계 지시가 있어요.";
  }
  return null;
}

/** Wishes to click on in the ✨ window. */
export const EXAMPLE_WISHES = [
  "매주 화요일에 캠핑 블로그 글 하나 올리고 싶어",
  "유튜브 쇼츠 대본을 주제만 주면 써 줬으면 해",
  "우리 가게 인스타 홍보 글을 매일 아침 써 줘",
];

/** Why the wish can't be sent (null: it can). */
export function goalProblem(goal: string): string | null {
  const g = goal.trim();
  if (!g) return "어떤 일인지 한두 문장으로 적어 주세요.";
  if (g.length > MAX_GOAL) return `${MAX_GOAL}자까지 적을 수 있어요.`;
  return null;
}

export function setRole(doc: KitDoc, key: string, patch: Partial<Omit<KitDocRole, "key">>): KitDoc {
  return { ...doc, roles: doc.roles.map((r) => (r.key === key ? { ...r, ...patch } : r)) };
}

function setRecipe(doc: KitDoc, index: number, change: (r: KitDocRecipe) => KitDocRecipe): KitDoc {
  return { ...doc, recipes: doc.recipes.map((r, i) => (i === index ? change(r) : r)) };
}

export function setRecipeText(doc: KitDoc, index: number, patch: Partial<Pick<KitDocRecipe, "title" | "about">>): KitDoc {
  return setRecipe(doc, index, (r) => ({ ...r, ...patch }));
}

export function setStep(doc: KitDoc, index: number, id: string, patch: Partial<Pick<KitDocNode, "role" | "prompt" | "confirm">>): KitDoc {
  return setRecipe(doc, index, (r) => ({ ...r, nodes: r.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }));
}

export function setGuide(doc: KitDoc, index: number, blank: string, patch: Partial<{ hint: string; example: string }>): KitDoc {
  return setRecipe(doc, index, (r) => {
    const had = r.fields[blank] ?? { hint: "", example: "" };
    return { ...r, fields: { ...r.fields, [blank]: { ...had, ...patch } } };
  });
}

/** The steps as the run goes (arrows forward), numbered from 1 on screen. */
export function stepsInOrder(recipe: KitDocRecipe): KitDocNode[] {
  const byId = new Map(recipe.nodes.map((n) => [n.id, n]));
  return nodeOrder(recipe.nodes, recipe.edges).map((id) => byId.get(id)!);
}

/** The recipe's 채울 칸 now (`{주제}` in the steps), in step order, each once. */
export function recipeBlanks(recipe: KitDocRecipe): string[] {
  const out: string[] = [];
  for (const n of stepsInOrder(recipe)) for (const b of blanksIn(n.prompt)) if (!out.includes(b)) out.push(b);
  return out;
}

/** Employees no step points at (still hired; the preview says so). */
export function idleRoles(doc: KitDoc): KitDocRole[] {
  const used = new Set(doc.recipes.flatMap((r) => r.nodes.map((n) => n.role)));
  return doc.roles.filter((r) => !used.has(r.key));
}

/** The doc to send: field guides only for blanks the steps still use. Ids and keys are kept as they are. */
export function docToInstall(doc: KitDoc): KitDoc {
  return {
    ...doc,
    recipes: doc.recipes.map((r) => {
      const blanks = new Set(recipeBlanks(r));
      return { ...r, fields: Object.fromEntries(Object.entries(r.fields).filter(([b]) => blanks.has(b))) };
    }),
  };
}

/** "매주 화 9:00", "평일 18:30", "매일 7:05". */
export function scheduleLabel(s: { days: number[]; at: string }): string {
  const days = daysLabel(s.days);
  const when = ["매일", "평일", "주말"].includes(days) ? days : `매주 ${days}`;
  return `${when} ${s.at.replace(/^0(\d)/, "$1")}`;
}

/** Why the scheduled run can't be made (null: it can): nobody is there to fill the blanks then. */
export function scheduleInputsProblem(blanks: string[], inputs: Record<string, string>): string | null {
  const empty = blanks.find((b) => !inputs[b]?.trim());
  if (empty) return `예약해 두려면 '${empty}' 칸을 채워 주세요.`;
  const long = blanks.find((b) => inputs[b].length > MAX_INPUT);
  if (long) return `'${long}' 칸은 ${MAX_INPUT}자까지예요.`;
  return null;
}

/** The schedule's inputs: exactly the recipe's blanks now. */
export function scheduleInputs(blanks: string[], inputs: Record<string, string>): Record<string, string> {
  return Object.fromEntries(blanks.map((b) => [b, (inputs[b] ?? "").trim()]));
}
