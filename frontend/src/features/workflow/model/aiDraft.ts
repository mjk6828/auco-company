import type { AiWorkflowDraft, RecipeNow, WorkflowDraft } from "../types";
import { fullEdge, isConditional } from "./branch";
import { formatOf } from "./exportResult";
import { MAX_TITLE, blanksOf } from "./graph";
import { MAX_ABOUT, guideOf } from "./recipe";
import { keepGrants } from "./grants";
import { orderOf } from "./steps";

/** Checked again by the backend (work/domain/workflow_draft.py `MAX_GOAL`, `MAX_ASK`). */
export const MAX_GOAL = 200;
export const MAX_ASK = 300;

/** ✨/💬 the answer as the editor's recipe: picture and look only (📤 publish settings are never in it, and 🔑 grants
 * never: whatever the answer says, every step starts with none). */
export function recipeOf(d: AiWorkflowDraft): WorkflowDraft {
  return {
    title: d.title.slice(0, MAX_TITLE),
    nodes: d.nodes.map(({ id, employee_id, prompt, confirm, x, y }) => ({ id, employee_id, prompt, confirm, x, y, grants: [] })),
    edges: d.edges.map(fullEdge),
    about: (d.about ?? "").slice(0, MAX_ABOUT),
    fields: Object.fromEntries(
      Object.entries(d.fields ?? {}).map(([k, v]) => [k, { hint: String(v.hint ?? ""), example: String(v.example ?? ""), long: v.long === true }]),
    ),
    deliverable: d.deliverable ?? null,
  };
}

/** ✨ a new recipe: also the 결과물 모양 it suggests (💬 never changes that). */
export function newRecipeOf(d: AiWorkflowDraft): WorkflowDraft {
  return { ...recipeOf(d), result_format: formatOf(d.result_format) };
}

/** 💬 the editor's recipe after the answer: the answer's picture and look, the owner's 📤 settings as they were, and
 * 🔑 each kept step's grants (same id and employee; a new step or a changed employee: none). */
export function revised(before: WorkflowDraft, d: AiWorkflowDraft): WorkflowDraft {
  return keepGrants(before, { ...before, ...recipeOf(d) });
}

/** 💬 what goes to the AI as `current`: the picture and look as they would be saved (no 📤 settings, no 🔑 grants). */
export function currentOf(d: WorkflowDraft): RecipeNow {
  const blanks = blanksOf(d);
  return {
    title: d.title.trim(),
    about: (d.about ?? "").trim(),
    nodes: d.nodes.map(({ id, employee_id, prompt, confirm, x, y }) => ({ id, employee_id, prompt, confirm, x, y })),
    edges: d.edges.map(fullEdge),
    fields: Object.fromEntries(
      Object.entries(d.fields ?? {})
        .filter(([k]) => blanks.includes(k))
        .map(([k, v]) => [k, { ...v, hint: v.hint.trim(), example: v.example.trim() }]),
    ),
    deliverable: d.deliverable && d.nodes.some((n) => n.id === d.deliverable) ? d.deliverable : null,
  };
}

/** Why ✨ 짜 주세요 can't be pressed yet (null: it can). */
export function goalProblem(goal: string, employees: number): string | null {
  if (employees === 0) return "먼저 직원을 채용해 주세요. 초안은 이 사무실 직원으로만 짜요.";
  const g = goal.trim();
  if (!g) return "어떤 일을 하고 싶은지 한 줄로 적어 주세요.";
  if (g.length > MAX_GOAL) return `하고 싶은 일은 ${MAX_GOAL}자까지 적을 수 있어요.`;
  return null;
}

/** Why 💬 고쳐 주세요 can't be pressed yet (null: it can). */
export function askProblem(ask: string): string | null {
  const a = ask.trim();
  if (!a) return "어떻게 고칠지 한 줄로 적어 주세요.";
  if (a.length > MAX_ASK) return `고칠 말은 ${MAX_ASK}자까지 적을 수 있어요.`;
  return null;
}

// ---------- 💬 what changed (the app compares; it doesn't take the AI's word) ----------

export type StepPart = "담당" | "지시" | "✋" | "조건";
export type StepChange = { kind: "new" } | { kind: "changed"; what: StepPart[] };
/** The recipe card's own boxes. */
export type LookPart = "title" | "about" | "fields" | "deliverable";

export interface RecipeDiff {
  /** Only steps that are new or changed. */
  steps: Record<string, StepChange>;
  /** Steps that were there before and are gone now, in the old order. */
  removed: { id: string; prompt: string }[];
  look: LookPart[];
}

/** The 결과물 node: the chosen one if it is there, else the last. */
function resultOf(d: WorkflowDraft): string | null {
  if (d.deliverable && d.nodes.some((n) => n.id === d.deliverable)) return d.deliverable;
  return orderOf(d.nodes, d.edges).at(-1) ?? null;
}

/** 🔀 a step's conditions and ↩ 다시 arrows, comparable (plain arrows are the picture's order, not shown). */
function pathsKey(d: WorkflowDraft, id: string): string {
  return d.edges
    .filter((e) => e.source === id && (isConditional(e) || e.again))
    .map((e) => JSON.stringify(fullEdge(e)))
    .sort()
    .join("|");
}

function sameFields(a: WorkflowDraft, b: WorkflowDraft): boolean {
  const ba = blanksOf(a);
  const bb = blanksOf(b);
  if (ba.length !== bb.length || ba.some((x) => !bb.includes(x))) return false;
  return ba.every((k) => {
    const ga = guideOf(a.fields, k);
    const gb = guideOf(b.fields, k);
    return ga.hint.trim() === gb.hint.trim() && ga.example.trim() === gb.example.trim() && !!ga.long === !!gb.long;
  });
}

export function diffRecipe(before: WorkflowDraft, after: WorkflowDraft): RecipeDiff {
  const old = new Map(before.nodes.map((n) => [n.id, n]));
  const now = new Set(after.nodes.map((n) => n.id));
  const steps: Record<string, StepChange> = {};
  for (const n of after.nodes) {
    const was = old.get(n.id);
    if (!was) {
      steps[n.id] = { kind: "new" };
      continue;
    }
    const what: StepPart[] = [];
    if (was.employee_id !== n.employee_id) what.push("담당");
    if (was.prompt.trim() !== n.prompt.trim()) what.push("지시");
    if (was.confirm !== n.confirm) what.push("✋");
    if (pathsKey(before, n.id) !== pathsKey(after, n.id)) what.push("조건");
    if (what.length) steps[n.id] = { kind: "changed", what };
  }
  const removed = orderOf(before.nodes, before.edges)
    .filter((id) => !now.has(id))
    .map((id) => ({ id, prompt: old.get(id)!.prompt }));
  const look: LookPart[] = [];
  if (before.title.trim() !== after.title.trim()) look.push("title");
  if ((before.about ?? "").trim() !== (after.about ?? "").trim()) look.push("about");
  if (!sameFields(before, after)) look.push("fields");
  if (resultOf(before) !== resultOf(after)) look.push("deliverable");
  return { steps, removed, look };
}

/** The owner changed a step card: its mark goes. */
export function touchStep(d: RecipeDiff, id: string): RecipeDiff {
  if (!(id in d.steps)) return d;
  const steps = { ...d.steps };
  delete steps[id];
  return { ...d, steps };
}

/** The owner changed one of the recipe card's boxes: its ✏️ goes. */
export function touchLook(d: RecipeDiff, part: LookPart): RecipeDiff {
  return d.look.includes(part) ? { ...d, look: d.look.filter((p) => p !== part) } : d;
}

/** "✏️ 바뀜: 담당·지시" */
export function changeLabel(c: StepChange): string {
  return c.kind === "new" ? "🆕 새 단계" : `✏️ 바뀜: ${c.what.join("·")}`;
}

/** The start of an order, one line (for "🗑 빠짐: …"). */
export function promptStart(prompt: string, max = 30): string {
  const line = prompt.trim().split("\n")[0].trim();
  if (!line) return "(지시 없음)";
  return line.length > max ? `${line.slice(0, max)}…` : line;
}
