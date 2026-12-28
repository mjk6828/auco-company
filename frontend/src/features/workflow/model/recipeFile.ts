import type { Employee } from "@/features/staff";
import type { FieldGuide, GrantKind, ResultFormat, Workflow, WorkflowDraft, WorkflowEdge, WorkflowNode } from "../types";
import { MAX_WHEN, fullEdge } from "./branch";
import { formatOf } from "./exportResult";
import { MAX_GRANTS, isBundle } from "./grants";
import { MAX_EDGES, MAX_NODES, MAX_POSITION, MAX_PROMPT, MAX_TITLE, blanksIn, cannotConnect, cannotGoBack } from "./graph";
import { MAX_ABOUT, MAX_EXAMPLE, MAX_HINT } from "./recipe";
import { STEP_GAP, STEP_LEFT, STEP_TOP } from "./steps";

/**
 * 📦 a recipe as a file (docs/specs/2026-12-27-recipe-file.md). Made and read in the browser; a recipe that came from
 * a file is saved like any other, so the backend checks it all again. The file may be someone else's: only known keys
 * are read, 📤 발행 and ⏰ 예약 never are, and its 🔑 grants are only offers the owner turns on.
 */
export const RECIPE_FILE_VERSION = 1;
export const MAX_FILE_BYTES = 10_000_000; // over 8 steps of 1,000 long grants and full instructions
const MAX_WHO = 60; // a name or a role: only shown, and matched with this office's employees

type Member = Pick<Employee, "id" | "name" | "role">;

export interface FileStep {
  id: string;
  /** Who did it where the file was made ("" when nobody was picked). */
  who: { name: string; role: string };
  prompt: string;
  confirm: boolean;
  choose: boolean;
  x: number;
  y: number;
  /** 🔑 what the step had: offers only, off until the owner turns them on. */
  grants: string[];
}

export interface RecipeFile {
  title: string;
  about: string;
  result_format: ResultFormat;
  deliverable: string | null;
  fields: Record<string, FieldGuide>;
  steps: FileStep[];
  arrows: Required<WorkflowEdge>[];
  /** 🔑 grants left out because they are not in a shape this app makes. */
  dropped: number;
}

// ---------- ⬇️ out ----------

/** The saved recipe as the file's text. No ids, no 📤 target, nothing about the employees but name and role. */
export function recipeFileText(w: Workflow, employees: Member[]): string {
  const blanks = blanksOfPrompts(w.nodes);
  return `${JSON.stringify(
    {
      auco_recipe: RECIPE_FILE_VERSION,
      title: w.title,
      about: w.about ?? "",
      result_format: formatOf(w.result_format),
      deliverable: w.deliverable ?? null,
      fields: Object.fromEntries(
        Object.entries(w.fields ?? {})
          .filter(([k]) => blanks.includes(k))
          .map(([k, f]) => [k, { hint: f.hint, example: f.example, long: f.long === true }]),
      ),
      steps: w.nodes.map((n) => {
        const who = employees.find((e) => e.id === n.employee_id);
        return {
          id: n.id,
          who: { name: who?.name ?? "", role: who?.role ?? "" },
          prompt: n.prompt,
          confirm: n.confirm,
          choose: n.choose === true,
          x: n.x,
          y: n.y,
          grants: n.grants ?? [],
        };
      }),
      arrows: w.edges.map(fullEdge),
    },
    null,
    2,
  )}\n`;
}

const PRIVATE: [string, RegExp][] = [
  ["컴퓨터 폴더 주소", /\/(?:Users|home)\/[^/\s]+|[A-Za-z]:\\Users\\/],
  ["이메일", /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/],
  ["전화번호", /(?<!\d)01[016789][-. ]?\d{3,4}[-. ]?\d{4}(?!\d)/],
  ["비밀 키처럼 보이는 글", /\b(?:sk-|gh[pousr]_|github_pat_|xox[abprs]-|AKIA|AIza)[\w-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|:\/\/[^\s/:@]+:[^\s/@]+@/],
];

/** What in the recipe looks private, by kind and place (never the words themselves). It can't find everything. */
export function privateHints(w: Workflow, order: string[]): string[] {
  const look = (where: string, text: string) => PRIVATE.filter(([, re]) => re.test(text)).map(([kind]) => `${where}: ${kind}`);
  const card = [w.title, w.about ?? "", ...Object.values(w.fields ?? {}).flatMap((f) => [f.hint, f.example])].join("\n");
  return [
    ...look("레시피 카드", card),
    ...order.flatMap((id, i) => {
      const n = w.nodes.find((x) => x.id === id);
      return n ? [...look(`${i + 1}번째 단계의 지시`, n.prompt), ...look(`${i + 1}번째 단계의 허락`, (n.grants ?? []).join("\n"))] : [];
    }),
    ...look("화살표 조건", w.edges.map((e) => e.when ?? "").join("\n")),
  ];
}

// ---------- ⬆️ in ----------

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** Characters that don't show (as the backend's `visible_text`): out, so what is read here is what is saved. */
const visible = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, (c) => (c === "\n" || c === "\t" || c === "\u200d" ? c : ""));
const oneLine = (s: string) => visible(s.replace(/\s/g, " ")).replace(/\s+/g, " ").trim();
const lengthOf = (s: string) => Array.from(s).length;
/** A name or role, cut short: only a hint, so a long or strange one never stops a file. */
const hint = (v: unknown) => (typeof v === "string" ? Array.from(oneLine(v)).slice(0, MAX_WHO).join("") : "");

function str(d: Json, key: string, what: string, max: number, lines = false): string {
  const v = d[key] ?? "";
  if (typeof v !== "string") throw new Error(`파일의 ${what} 칸이 글이 아니에요.`);
  const text = lines ? visible(v).trim() : oneLine(v);
  if (lengthOf(text) > max) throw new Error(`파일의 ${what} 칸이 너무 길어요(${max}자까지).`);
  return text;
}

function list(d: Json, key: string, what: string, max: number): Json[] {
  const v = d[key] ?? [];
  if (!Array.isArray(v) || !v.every(isObject)) throw new Error(`파일의 ${what} 모양이 이상해요.`);
  if (v.length > max) throw new Error(`${what}은(는) ${max}개까지예요. 파일에는 ${v.length}개가 있어요.`);
  return v;
}

const position = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MAX_POSITION;

const LABEL = "[a-z0-9](?:[a-z0-9-]*[a-z0-9])?";
const RULE = new RegExp(`^(?:@[a-z][a-z-]{0,30}|WebSearch|WebFetch\\(domain:(?![\\d.]+\\))${LABEL}(?:\\.${LABEL})+\\)|Bash\\((?!-)(.{1,300})\\))$`, "u");
// never remembered by an approval card: rule syntax, joined commands, what can't be seen (backend approval.py `bash_rule`)
const NEVER = /[()*,\\;&|`<>]|\$\{|[\p{C}\p{Zl}\p{Zp}]|(?! )\p{Zs}|^\s|\s$/u;

/** 🔑 looks like a grant this app makes. Which commands are too risky is the backend's to say (when saving). */
function grantShaped(g: unknown): g is string {
  const m = typeof g === "string" ? RULE.exec(g) : null;
  return m !== null && !(m[1] !== undefined && NEVER.test(m[1]));
}

/** Reads a file's text; throws an Error in plain Korean when it can't be a recipe. */
export function readRecipeFile(text: string): RecipeFile {
  let d: unknown;
  try {
    d = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("레시피 파일이 아니에요. 이 앱에서 내보낸 .auco.json 파일을 골라 주세요.");
  }
  if (!isObject(d) || d.auco_recipe === undefined) throw new Error("레시피 파일이 아니에요. 이 앱에서 내보낸 .auco.json 파일을 골라 주세요.");
  if (typeof d.auco_recipe !== "number" || !Number.isInteger(d.auco_recipe) || d.auco_recipe < 1) throw new Error("파일의 판 번호가 이상해요.");
  if (d.auco_recipe > RECIPE_FILE_VERSION) throw new Error("더 새로운 앱에서 만든 파일이에요. 앱을 업데이트한 뒤 가져와 주세요.");

  let dropped = 0;
  const ids = new Map<string, string>(); // the file's ids → ours (n1, n2…): a stranger's id never gets further
  const steps = list(d, "steps", "단계", MAX_NODES).map((s, i): FileStep => {
    const at = `${i + 1}번째 단계`;
    if (typeof s.id !== "string" || !/^[A-Za-z0-9]{1,12}$/.test(s.id)) throw new Error(`파일의 ${at} 이름이 올바르지 않아요.`);
    if (ids.has(s.id)) throw new Error("파일에 이름이 같은 단계가 둘 있어요.");
    ids.set(s.id, `n${i + 1}`);
    const who = isObject(s.who) ? s.who : {};
    const raw = Array.isArray(s.grants) ? s.grants : [];
    const grants = [...new Set(raw.filter(grantShaped))];
    dropped += new Set(raw).size - Math.min(grants.length, MAX_GRANTS);
    const placed = position(s.x) && position(s.y);
    return {
      id: ids.get(s.id)!,
      who: { name: hint(who.name), role: hint(who.role) },
      prompt: str(s, "prompt", `${at} 지시`, MAX_PROMPT, true),
      confirm: s.confirm === true || s.choose === true,
      choose: s.choose === true,
      x: placed ? (s.x as number) : STEP_LEFT + i * STEP_GAP,
      y: placed ? (s.y as number) : STEP_TOP,
      grants: grants.slice(0, MAX_GRANTS),
    };
  });
  if (steps.length === 0) throw new Error("파일에 단계가 없어요.");

  const arrows = list(d, "arrows", "화살표", MAX_EDGES).map((a): Required<WorkflowEdge> => {
    const source = ids.get(a.source as string);
    const target = ids.get(a.target as string);
    if (!source || !target) throw new Error("파일의 화살표가 없는 단계를 가리켜요.");
    const otherwise = a.otherwise === true;
    return { source, target, when: otherwise ? "" : str(a, "when", "화살표 조건", MAX_WHEN), otherwise, again: a.again === true };
  });
  checkArrows(steps, arrows);

  const blanks = blanksOfPrompts(steps);
  const guides = isObject(d.fields) ? d.fields : {};
  let long = false; // 📄 one per recipe
  const fields = Object.fromEntries(
    blanks.flatMap((b): [string, FieldGuide][] => {
      const g = Object.hasOwn(guides, b) ? guides[b] : null;
      if (!isObject(g)) return [];
      const isLong = g.long === true && !long;
      long ||= isLong;
      return [[b, { hint: str(g, "hint", `${b} 안내`, MAX_HINT), example: str(g, "example", `${b} 예시`, MAX_EXAMPLE), long: isLong }]];
    }),
  );
  return {
    title: str(d, "title", "이름", MAX_TITLE),
    about: str(d, "about", "한 줄 설명", MAX_ABOUT),
    result_format: formatOf(d.result_format),
    deliverable: ids.get(d.deliverable as string) ?? null,
    fields,
    steps,
    arrows,
    dropped,
  };
}

function blanksOfPrompts(steps: Pick<WorkflowNode, "prompt">[]): string[] {
  return [...new Set(steps.flatMap((s) => blanksIn(s.prompt)))];
}

/** Arrows the screens can't draw (a missing step, a loop, the same one twice) stop the file; a 갈림길 whose conditions
 * are not complete is left for the editor to point out. */
function checkArrows(steps: FileStep[], arrows: Required<WorkflowEdge>[]) {
  let d: WorkflowDraft = { title: "", nodes: steps.map((s) => ({ ...s, employee_id: null })), edges: [] };
  // ↩ 다시 goes back along the others: they are laid first
  for (const a of [...arrows.filter((x) => !x.again), ...arrows.filter((x) => x.again)]) {
    const why = a.again ? cannotGoBack(d, a.source, a.target) : cannotConnect(d, a.source, a.target);
    if (why) throw new Error(`파일의 화살표를 그릴 수 없어요. ${why}`);
    d = { ...d, edges: [...d.edges, a] };
  }
}

/** Who does each step here: the same name and role, else the same name, else the same role (null: nobody like that). */
export function guessStaff(file: RecipeFile, employees: Member[]): Record<string, number | null> {
  const same = (a: string, b: string) => a !== "" && hint(a.normalize("NFC")) === hint(b.normalize("NFC"));
  return Object.fromEntries(
    file.steps.map(({ id, who }) => {
      const found =
        employees.find((e) => same(who.name, e.name) && same(who.role, e.role)) ??
        employees.find((e) => same(who.name, e.name)) ??
        employees.find((e) => same(who.role, e.role));
      return [id, found?.id ?? null];
    }),
  );
}

/** 🔑 the step's grants that can be offered here: rules, and bundles this app knows. */
export function offered(step: Pick<FileStep, "grants">, kinds: Pick<GrantKind, "key">[]): string[] {
  return step.grants.filter((g) => !isBundle(g) || kinds.some((k) => k.key === g));
}

/** The unsaved recipe the editor opens: the employees and the 🔑 grants the owner picked (`on`: step → grants; only ones
 * from the file, only on a step with someone on it). */
export function draftFromFile(file: RecipeFile, staff: Record<string, number | null>, on: Record<string, string[]>): WorkflowDraft {
  return {
    title: file.title,
    about: file.about,
    result_format: file.result_format,
    deliverable: file.deliverable,
    fields: file.fields,
    nodes: file.steps.map(({ id, prompt, confirm, choose, x, y, grants }) => {
      const employee_id = staff[id] ?? null;
      const chosen = on[id] ?? [];
      return { id, employee_id, prompt, confirm, choose, x, y, grants: employee_id === null ? [] : grants.filter((g) => chosen.includes(g)) };
    }),
    edges: file.arrows,
  };
}
