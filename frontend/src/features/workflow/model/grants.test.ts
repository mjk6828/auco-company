import { describe, expect, it } from "vitest";
import type { GrantKind, Readiness, Workflow, WorkflowDraft, WorkflowNode } from "../types";
import {
  MAX_GRANTS,
  addGrant,
  addGrantToAll,
  clearMovedGrants,
  grantChoices,
  grantLabel,
  offerPicks,
  reassigned,
  readinessSummary,
  removeGrant,
  unrememberable,
  withPicks,
} from "./grants";
import { recipeBody } from "./recipe";

const kinds: GrantKind[] = [
  { key: "@git-look", label: "👀 git 살펴보기", about: "읽기만", rules: ["Bash(git status)", "Bash(git diff:*)"] },
  {
    key: "@git-save",
    label: "📝 git 새 브랜치에 기록",
    about: "기록",
    rules: ["Bash(git status)", "Bash(git diff:*)", "Bash(git add:*)"],
  },
  { key: "@mkdir", label: "📁 폴더 만들기", about: "폴더", rules: ["Bash(mkdir:*)"] },
];

const node = (id: string, employee_id: number | null, grants?: string[]): WorkflowNode => ({
  id,
  employee_id,
  prompt: "",
  confirm: false,
  x: 0,
  y: 0,
  ...(grants ? { grants } : {}),
});

const draft = (nodes: WorkflowNode[]): WorkflowDraft => ({ title: "t", nodes, edges: [] });

const ask = (over: Partial<Readiness["steps"][number]["asks"][number]> = {}) => ({
  plain: "명령을 실행하려고 해요",
  summary: "Bash: git add a.md",
  times: 1,
  answered: "allowed" as const,
  covered: false,
  offer: { grant: "@git-save", label: "📝 git 새 브랜치에 기록" },
  ...over,
});

describe("🔑 grants on a step", () => {
  it("labels bundles and rules in words", () => {
    expect(grantLabel("@git-save", kinds)).toBe("📝 git 새 브랜치에 기록");
    expect(grantLabel("@unknown", kinds)).toBe("@unknown");
    expect(grantLabel("Bash(npm test)", kinds)).toBe("💻 npm test");
    expect(grantLabel("WebFetch(domain:example.com)", kinds)).toBe("🌐 example.com 읽기");
    expect(grantLabel("WebSearch", kinds)).toBe("🔎 웹 검색");
    expect(grantLabel("Bash(ls \u202Etxt)", kinds)).toBe("💻 ls ⟨U+202E⟩txt");
  });

  it("adds once, up to the limit, and removes", () => {
    let d = draft([node("n1", 1)]);
    d = addGrant(d, "n1", "@mkdir");
    expect(addGrant(d, "n1", "@mkdir")).toEqual(d);
    expect(d.nodes[0].grants).toEqual(["@mkdir"]);
    for (let i = 0; i < MAX_GRANTS + 3; i++) d = addGrant(d, "n1", `Bash(echo ${i})`);
    expect(d.nodes[0].grants).toHaveLength(MAX_GRANTS);
    expect(removeGrant(d, "n1", "@mkdir").nodes[0].grants).not.toContain("@mkdir");
  });

  it("clears a step's grants when its employee changes (only that step)", () => {
    const before = draft([node("n1", 1, ["@mkdir"]), node("n2", 2, ["@git-look"])]);
    const after = { ...before, nodes: [{ ...before.nodes[0], employee_id: 3 }, before.nodes[1]] };
    const { draft: fixed, cleared } = clearMovedGrants(before, after);
    expect(cleared).toEqual(["n1"]);
    expect(fixed.nodes.map((n) => n.grants)).toEqual([[], ["@git-look"]]);
    // nothing to clear: the same draft back
    expect(clearMovedGrants(before, before)).toEqual({ draft: before, cleared: [] });
    expect(reassigned(before, { ...before, nodes: [node("n1", 3), before.nodes[1]] })).toEqual(["n1"]);
    const noGrants = draft([node("n1", 1)]);
    expect(clearMovedGrants(noGrants, { ...noGrants, nodes: [node("n1", 2)] }).cleared).toEqual([]);
  });

  it("is always sent, as an empty list when a step has none", () => {
    expect(recipeBody(draft([node("n1", 1), node("n2", 1, ["@mkdir"])])).nodes.map((n) => n.grants)).toEqual([[], ["@mkdir"]]);
  });

  it("offers bundles it lacks (not ones already inside another) and remembered-able asks not covered", () => {
    const r: Readiness = {
      runs_seen: 3,
      status: "asks",
      steps: [
        {
          node: "n1",
          name: "1. 토리",
          asks: [
            ask({ offer: { grant: "Bash(npm test)" }, summary: "Bash: npm test" }),
            ask({ offer: { grant: "Bash(npm test)" } }),
            ask({ offer: { grant: "Bash(ls)" }, covered: true }),
            ask({ offer: null }),
          ],
        },
      ],
    };
    const choices = grantChoices(node("n1", 1, ["@git-save"]), kinds, r);
    expect(choices.map((c) => c.grant)).toEqual(["@mkdir", "Bash(npm test)"]);
    expect(choices[1]).toMatchObject({ label: "💻 npm test", from: "asked", detail: ["Bash: npm test"] });
    expect(grantChoices(node("n2", 1), kinds, r).map((c) => c.grant)).toEqual(["@git-look", "@git-save", "@mkdir"]);
  });
});

describe("🧪 readiness", () => {
  it("says not yet, nothing asked, or covered now", () => {
    expect(readinessSummary(null).state).toBe("loading");
    expect(readinessSummary({ runs_seen: 0, status: "unknown", steps: [] }).state).toBe("unknown");
    expect(readinessSummary({ runs_seen: 3, status: "ok", steps: [] }).title).toBe("✅ 지난 3번 실행에서 아무것도 묻지 않았어요.");
    const covered: Readiness = { runs_seen: 2, status: "ok", steps: [{ node: "n1", name: "1. 토리", asks: [ask({ covered: true })] }] };
    expect(readinessSummary(covered).title).toMatch("이제 묻지 않아요");
  });

  it("lists the steps that still ask, with how many went unanswered", () => {
    const r: Readiness = {
      runs_seen: 3,
      status: "asks",
      steps: [
        { node: "n1", name: "1. 콩이", asks: [ask({ covered: true })] },
        { node: "n2", name: "2. 토리", asks: [ask(), ask({ answered: "timeout", offer: null })] },
      ],
    };
    const s = readinessSummary(r);
    expect(s.state).toBe("asks");
    expect(s.lines).toEqual(['⚠️ "2. 토리" 단계에서 2가지를 물었어요(⏰ 1번은 아무도 답하지 않았어요).']);
    expect(offerPicks(r, kinds)).toEqual([
      { node: "n2", step: "2. 토리", grant: "@git-save", label: "📝 git 새 브랜치에 기록", plain: "명령을 실행하려고 해요", summary: "Bash: git add a.md" },
    ]);
    expect(unrememberable(r)).toEqual({ joined: 0, other: 1 });
  });

  it("never offers what hides characters, and tells joined commands from the rest", () => {
    const r: Readiness = {
      runs_seen: 3,
      status: "asks",
      steps: [
        {
          node: "n1",
          name: "1. 토리",
          asks: [
            ask({ summary: "Bash: git add \u200Ba.md" }),
            ask({ offer: { grant: "Bash(npm test\u202E)" }, summary: "Bash: npm test" }),
            ask({ offer: null, summary: "Bash: git add a && git commit -m x" }),
            ask({ offer: null, summary: "Bash: rm -rf build" }),
            ask({ offer: null, summary: "Write: notes.md" }),
          ],
        },
      ],
    };
    expect(offerPicks(r, kinds)).toEqual([]);
    expect(grantChoices(node("n1", 1, ["@git-look", "@git-save", "@mkdir"]), kinds, r)).toEqual([]);
    expect(unrememberable(r)).toEqual({ joined: 1, other: 4 });
  });

  it("adds the picked grants to the saved recipe, skipping steps that are gone", () => {
    const w = {
      id: 1,
      title: "t",
      nodes: [node("n1", 1, ["@mkdir"])],
      edges: [],
      publish_stage: "ready",
      publish_to: null,
    } as unknown as Workflow;
    const { draft: d, skipped } = withPicks(w, [
      { node: "n1", grant: "@git-save" },
      { node: "gone", grant: "@mkdir" },
    ]);
    expect(d.nodes[0].grants).toEqual(["@mkdir", "@git-save"]);
    expect(skipped).toBe(1);
  });
});

describe("🌐 reading bundles", () => {
  it("adds one to every step with someone on it and room for it", () => {
    const full = Array.from({ length: MAX_GRANTS }, (_, i) => `Bash(npm run t${i})`);
    const next = addGrantToAll(draft([node("a", 1), node("b", null), node("c", 2, full), node("d", 2, ["@web-found"])]), "@web-found");
    expect(next.nodes.map((n) => n.grants ?? [])).toEqual([["@web-found"], [], full, ["@web-found"]]);
  });
  it("says which bundles may go to every step", () => {
    const web: GrantKind = { key: "@web-found", label: "🌐 찾은 페이지 읽기", about: "읽기", rules: ["주소 그대로"], all: true };
    expect(grantChoices(node("a", 1), [...kinds, web], null).map((c) => c.all)).toEqual([false, false, false, true]);
  });
  it("tells that a found page may still ask", () => {
    const asks = [ask({ summary: "WebFetch: https://a.com/1", covered: true, maybe: true, offer: null })];
    const r: Readiness = { runs_seen: 1, status: "ok", steps: [{ node: "a", name: "1. 토리", asks }] };
    expect(readinessSummary(r)).toMatchObject({ state: "ok", lines: [expect.stringContaining("검색 결과에 없던 주소")] });
  });
});
