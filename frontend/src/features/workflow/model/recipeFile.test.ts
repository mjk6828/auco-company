import { describe, expect, it } from "vitest";
import type { Workflow, WorkflowNode } from "../types";
import { MAX_GRANTS } from "./grants";
import { MAX_NODES, MAX_PROMPT, problems } from "./graph";
import { guideOf, recipeBody } from "./recipe";
import { MAX_FILE_BYTES, draftFromFile, guessStaff, offered, privateHints, readRecipeFile, recipeFileText } from "./recipeFile";

const staff = [
  { id: 11, name: "도토리", role: "리서처" },
  { id: 12, name: "몽글", role: "작가" },
];
const node = (id: string, employee_id: number | null, more: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id, employee_id, prompt: `${id} 일`, confirm: false, x: 40, y: 40, grants: [], choose: false, ...more,
});
const recipe = (more: Partial<Workflow> = {}): Workflow => ({
  id: 7, office_id: 5, title: "오늘의 소식", about: "아침 소식",
  nodes: [
    node("n1", 11, { prompt: "{주제}를 찾아요\n둘째 줄 👨‍👩‍👧", confirm: true, choose: true, grants: ["@web-found", "Bash(npm test)", "WebFetch(domain:a.go.kr)", "WebSearch"] }),
    node("n2", 12, { x: 300 }),
    node("n3", 11, { x: 560 }),
  ],
  edges: [
    { source: "n1", target: "n2", when: "", otherwise: false, again: false },
    { source: "n2", target: "n3", when: "", otherwise: true, again: false },
    { source: "n2", target: "n1", when: "더 찾아야 하면", otherwise: false, again: true },
  ],
  blanks: ["주제"], version: 3, created_at: "", updated_at: "",
  fields: { 주제: { hint: "무엇?", example: "금리", long: true } },
  deliverable: "n2", result_node: "n2", publish_stage: "auto", publish_to: { kind: "github_pr", branch_blank: "주제" },
  auto_off_reason: "", result_format: "blog", ...more,
});
const file = (change: (d: Record<string, unknown> & { steps: Record<string, unknown>[]; arrows: Record<string, unknown>[] }) => void) => {
  const d = JSON.parse(recipeFileText(recipe(), staff));
  change(d);
  return JSON.stringify(d);
};

describe("⬇️ 내보내기", () => {
  it("carries the recipe but no ids, 📤 or versions", () => {
    const d = JSON.parse(recipeFileText(recipe(), staff));
    expect(Object.keys(d).sort()).toEqual(["about", "arrows", "auco_recipe", "deliverable", "fields", "result_format", "steps", "title"]);
    expect(Object.keys(d.steps[0]).sort()).toEqual(["choose", "confirm", "grants", "id", "prompt", "who", "x", "y"]);
    expect(d.steps[0].who).toEqual({ name: "도토리", role: "리서처" });
  });
  it("comes back the same, with the grants the owner turned on", () => {
    const read = readRecipeFile(recipeFileText(recipe(), staff));
    const all = Object.fromEntries(read.steps.map((s) => [s.id, s.grants]));
    const back = recipeBody(draftFromFile(read, guessStaff(read, staff), all));
    const w = recipe();
    expect(back).toMatchObject({ title: w.title, about: w.about, nodes: w.nodes, edges: w.edges, fields: w.fields, deliverable: "n2", result_format: "blog" });
    expect(back.publish_to ?? null).toBeNull();
    expect(problems(back, [11, 12]).save).toEqual([]);
  });
  it("a completely full recipe still fits, with every grant", () => {
    const nodes = Array.from({ length: MAX_NODES }, (_, n) =>
      node(`n${n + 1}`, 11, {
        prompt: "가".repeat(MAX_PROMPT),
        grants: Array.from({ length: MAX_GRANTS }, (_, i) => `Bash(echo ${"가".repeat(280)}${i})`),
      }),
    );
    const text = recipeFileText(recipe({ nodes, edges: [], deliverable: "n1", result_node: "n1" }), staff);
    expect(new TextEncoder().encode(text).length).toBeLessThan(MAX_FILE_BYTES);
    const read = readRecipeFile(text);
    expect(read.steps.map((s) => s.grants.length)).toEqual(nodes.map(() => MAX_GRANTS));
    expect(read.dropped).toBe(0);
  });
  it("points at private-looking words by place, without repeating them", () => {
    const w = recipe();
    w.nodes[1].prompt = "/Users/kim/work 를 보고 a.b@example.com 으로";
    w.nodes[2].grants = ["Bash(ls /Users/kim)"];
    const hints = privateHints(w, ["n1", "n2", "n3"]);
    expect(hints).toEqual(["2번째 단계의 지시: 컴퓨터 폴더 주소", "2번째 단계의 지시: 이메일", "3번째 단계의 허락: 컴퓨터 폴더 주소"]);
    expect(privateHints(recipe(), ["n1", "n2", "n3"])).toEqual([]);
  });
});

describe("⬆️ 가져오기", () => {
  it("refuses what is not a recipe file", () => {
    for (const t of ["", "글", "[]", "null", "{}", '{"title":"x"}']) expect(() => readRecipeFile(t)).toThrow("레시피 파일이 아니에요");
    expect(() => readRecipeFile(file((d) => (d.auco_recipe = 2)))).toThrow("더 새로운 앱");
    expect(() => readRecipeFile(file((d) => (d.auco_recipe = "1")))).toThrow("판 번호");
    expect(() => readRecipeFile(file((d) => (d.steps = [])))).toThrow("단계가 없어요");
    expect(() => readRecipeFile(file((d) => (d.steps = Array(9).fill(d.steps[0]))))).toThrow("8개까지");
    expect(() => readRecipeFile(file((d) => (d.steps[1].id = "n1")))).toThrow("이름이 같은");
    expect(() => readRecipeFile(file((d) => (d.steps[1].id = "../x")))).toThrow("올바르지 않아요");
    expect(() => readRecipeFile(file((d) => (d.steps[1].prompt = 3)))).toThrow("글이 아니에요");
    expect(() => readRecipeFile(file((d) => (d.steps[1].prompt = "가".repeat(4001))))).toThrow("너무 길어요");
  });
  it("refuses arrows that can't be drawn", () => {
    const arrow = (source: string, target: string, again = false) => ({ source, target, when: again ? "또" : "", otherwise: false, again });
    const bad = (...arrows: object[]) => expect(() => readRecipeFile(file((d) => (d.arrows = arrows as Record<string, unknown>[])))).toThrow("화살표를 그릴 수 없어요");
    expect(() => readRecipeFile(file((d) => (d.arrows = [arrow("n1", "n9")])))).toThrow("없는 단계를 가리켜요");
    bad(arrow("n1", "n1"));
    bad(arrow("n1", "n2"), arrow("n1", "n2"));
    bad(arrow("n1", "n2"), arrow("n2", "n1"));
    bad(arrow("n1", "n2"), arrow("n1", "n3", true));
  });
  it("never reads 📤 or unknown keys, and takes out characters that don't show", () => {
    const read = readRecipeFile(
      `\uFEFF${file((d) => {
        d.publish_stage = "auto";
        d.schedule = { at: "08:00" };
        d.steps[1].employee_id = 11;
        d.steps[1].permission_mode = "bypassPermissions";
        d.steps[1].prompt = "글\u202e을\u200b 써요";
      })}`,
    );
    const draft = draftFromFile(read, {}, {});
    expect(draft.nodes[1]).toEqual({ id: "n2", employee_id: null, prompt: "글을 써요", confirm: false, choose: false, x: 300, y: 40, grants: [] });
    expect(JSON.stringify(draft)).not.toMatch(/auto|schedule|bypass/);
  });
  it("offers only grants in a shape this app makes, all off until picked", () => {
    const read = readRecipeFile(
      file((d) => (d.steps[0].grants = ["@web-found", "@made-up", "WebSearch", "WebSearch", "Write", "Bash(a\u202eb)", "Bash(x\ny)", 3, "WebFetch(domain:a.kr) Bash(x)"])),
    );
    expect(read.steps[0].grants).toEqual(["@web-found", "@made-up", "WebSearch"]);
    expect(read.dropped).toBe(5);
    expect(offered(read.steps[0], [{ key: "@web-found" }])).toEqual(["@web-found", "WebSearch"]);
    expect(draftFromFile(read, { n1: 11 }, {}).nodes[0].grants).toEqual([]);
    expect(draftFromFile(read, { n1: 11 }, { n1: ["WebSearch", "Bash(rm -rf x)"] }).nodes[0].grants).toEqual(["WebSearch"]);
    expect(draftFromFile(read, { n1: null }, { n1: ["WebSearch"] }).nodes[0].grants).toEqual([]);
  });
  it("leaves out rules an approval card never makes, and counts characters like the server", () => {
    const bad = ["Bash(a; b)", "Bash(a && b)", "Bash(ls *)", "Bash(ls\u00a0x)", "Bash(ls \u{e0041})", "Bash(-x)", "WebFetch(domain:1.2.3.4)", "WebFetch(domain:localhost)", "WebFetch(domain:-a.kr)"];
    const good = [`Bash(echo ${"😀".repeat(290)})`, "WebFetch(domain:news.nate.com)"];
    const read = readRecipeFile(file((d) => (d.steps[0].grants = [...bad, ...good])));
    expect(read.steps[0].grants).toEqual(good);
    expect(read.dropped).toBe(bad.length);
    const long = readRecipeFile(file((d) => (d.steps[1].prompt = "😀".repeat(4000))));
    expect(problems(draftFromFile(long, {}, {}), []).save).toEqual([]);
  });
  it("gives steps our own ids, so a name every object has can't break a screen", () => {
    const text = file((d) => {
      d.steps[0].id = "constructor";
      d.steps[2].id = "toString";
      d.steps[1].prompt = "{constructor} {valueOf}";
      d.fields = { constructor: { hint: "무엇?" } };
      d.deliverable = "toString";
      d.arrows = [
        { source: "n2", target: "constructor", when: "또", again: true },
        { source: "constructor", target: "n2" },
        { source: "n2", target: "toString", otherwise: true },
      ];
    });
    const read = readRecipeFile(text);
    expect(read.steps.map((s) => s.id)).toEqual(["n1", "n2", "n3"]);
    expect(read.arrows.map((a) => `${a.source}>${a.target}`)).toEqual(["n2>n1", "n1>n2", "n2>n3"]);
    expect(read.deliverable).toBe("n3");
    expect(guideOf(read.fields, "constructor").hint).toBe("무엇?");
    expect(guideOf(read.fields, "valueOf")).toEqual({ hint: "", example: "" });
  });
  it("never stops at a long or missing employee", () => {
    const long = [{ id: 11, name: "가".repeat(80), role: "나".repeat(80) }];
    const w = recipe();
    w.nodes[1].employee_id = null;
    const read = readRecipeFile(recipeFileText(w, long));
    expect(guessStaff(read, long)).toEqual({ n1: 11, n2: null, n3: 11 });
  });
  it("lays out steps with no place, keeps one 긴 칸 and forgets a missing 결과물", () => {
    const read = readRecipeFile(
      file((d) => {
        d.steps[1].x = -5;
        d.steps[1].prompt = "{메모}";
        d.fields = { 주제: { long: true }, 메모: { long: true }, 없는칸: { hint: "x" } };
        d.deliverable = "n9";
      }),
    );
    expect([read.steps[1].x, read.steps[1].y]).toEqual([300, 40]);
    expect(read.fields).toEqual({ 주제: { hint: "", example: "", long: true }, 메모: { hint: "", example: "", long: false } });
    expect(read.deliverable).toBeNull();
  });
  it("guesses who does it: name and role, then name, then role", () => {
    const read = readRecipeFile(recipeFileText(recipe(), staff));
    expect(guessStaff(read, staff)).toEqual({ n1: 11, n2: 12, n3: 11 });
    const other = [{ id: 1, name: "콩이", role: "리서처" }, { id: 2, name: "몽글", role: "개발자" }, { id: 3, name: "도토리", role: "리서처" }];
    expect(guessStaff(read, other)).toEqual({ n1: 3, n2: 2, n3: 3 });
    expect(guessStaff(read, other.slice(0, 1))).toEqual({ n1: 1, n2: null, n3: 1 });
  });
});
