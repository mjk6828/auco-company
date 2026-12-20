import { describe, expect, it } from "vitest";
import type { WorkflowEdge } from "../types";
import {
  MAX_WHEN,
  SKIPPABLE_RESULT,
  ancestors,
  branchProblems,
  dropEdge,
  edgeKey,
  edgeProblems,
  forward,
  fullEdge,
  isBranchNode,
  isConditional,
  mayBeSkipped,
  pathsOf,
  retarget,
  setOtherwise,
  setWhen,
  tidyBranch,
  whenOf,
} from "./branch";

const e = (source: string, target: string, more: Partial<WorkflowEdge> = {}): WorkflowEdge => ({ source, target, ...more });
const nodes = (...ids: string[]) => ids.map((id) => ({ id }));

// 조사 a → 작가 b → 검토 c (↩ to b if 고칠 점이 있으면, else → 제목 d)
const review: WorkflowEdge[] = [
  e("a", "b"),
  e("b", "c"),
  e("c", "b", { when: "고칠 점이 있으면", again: true }),
  e("c", "d", { otherwise: true }),
];

describe("🔀 arrows", () => {
  it("reads conditions as saved: one line, nothing on 그 밖에", () => {
    expect(whenOf({ when: "  고칠 점이\n 있으면 " })).toBe("고칠 점이 있으면");
    expect(whenOf({ when: "무시", otherwise: true })).toBe("");
    expect(isConditional({ when: "  " })).toBe(false);
    expect(isConditional({ otherwise: true })).toBe(true);
    expect(fullEdge(e("a", "b"))).toEqual({ source: "a", target: "b", when: "", otherwise: false, again: false });
    expect(edgeKey(e("a", "b"))).toBe("a>b");
  });

  it("knows 갈림길 nodes, their paths and what comes before", () => {
    expect(isBranchNode(review, "c")).toBe(true);
    expect(isBranchNode(review, "b")).toBe(false);
    expect(pathsOf(review, "c").map((x) => x.target)).toEqual(["b", "d"]);
    expect(forward(review)).toHaveLength(3);
    expect([...ancestors(review, "c")].sort()).toEqual(["a", "b"]);
    expect(ancestors(review, "a").size).toBe(0); // ↩ c → b doesn't put c before b
  });
});

describe("branchProblems (the backend's rules)", () => {
  it("is quiet for a good picture", () => {
    expect(branchProblems({ edges: review })).toEqual([]);
    expect(branchProblems({ edges: [e("a", "b"), e("a", "c")] })).toEqual([]);
  });

  it("wants a condition on ↩ 다시 and only back to an earlier step", () => {
    const pending = [e("a", "b"), e("b", "a", { again: true })];
    expect(branchProblems({ edges: pending })).toEqual(["↩ 다시 화살표에는 조건을 적어 주세요."]);
    expect(edgeProblems({ edges: pending })).toEqual({ "b>a": ["↩ 다시 화살표에는 조건을 적어 주세요."] });
    const otherwise = [e("a", "b"), e("b", "a", { again: true, otherwise: true })];
    expect(branchProblems({ edges: otherwise })).toEqual(["↩ 다시 화살표에는 조건을 적어 주세요."]);
    const ahead = [e("a", "b"), e("a", "c", { when: "x", again: true })];
    expect(branchProblems({ edges: ahead })).toContain("↩ 다시 화살표는 앞 단계로만 그릴 수 있어요.");
  });

  it("wants every arrow out of a 갈림길 to have a condition, or one 그 밖에", () => {
    const plain = [e("a", "b", { when: "짧으면" }), e("a", "c")];
    expect(branchProblems({ edges: plain })).toEqual([
      "갈림길 단계에서 나가는 화살표에는 모두 조건을 적거나 하나만 '그 밖에'로 해 주세요.",
    ]);
    expect(edgeProblems({ edges: plain })).toHaveProperty("a>c");
    const two = [e("a", "b", { when: "짧으면" }), e("a", "c", { otherwise: true }), e("a", "d", { otherwise: true })];
    expect(branchProblems({ edges: two })).toEqual(["'그 밖에' 화살표는 갈림길마다 하나만 그릴 수 있어요."]);
  });

  it("counts paths, conditions and condition length", () => {
    const five = ["b", "c", "d", "f", "g"].map((t) => e("a", t, { when: `${t}이면` }));
    expect(branchProblems({ edges: five })).toEqual(["갈림길 하나에서 나가는 길은 4개까지예요."]);
    const nine = Array.from({ length: 9 }, (_, i) => e(`s${i}`, `t${i}`, { when: "x" }));
    expect(branchProblems({ edges: nine })).toContain("조건이 있는 화살표는 8개까지 그릴 수 있어요.");
    const long = [e("a", "b", { when: "가".repeat(MAX_WHEN + 1) }), e("a", "c", { otherwise: true })];
    expect(branchProblems({ edges: long })).toEqual([`화살표 조건은 ${MAX_WHEN}자까지 적을 수 있어요.`]);
  });
});

describe("changing paths", () => {
  it("a condition makes the one plain arrow next to it 그 밖에, and taking it away undoes that", () => {
    const pending = [e("a", "b"), e("b", "c"), e("c", "b", { again: true, when: "" })];
    const written = setWhen(pending, "c", "b", "고칠 점이 있으면");
    expect(written).toEqual([e("a", "b"), e("b", "c"), e("c", "b", { again: true, when: "고칠 점이 있으면", otherwise: false })]);
    // c has no arrow on: nothing to make 그 밖에 (the last step may just end)
    const withNext = setWhen([...pending, e("c", "d")], "c", "b", "고칠 점이 있으면");
    expect(withNext.find((x) => x.target === "d")).toEqual(e("c", "d", { when: "", otherwise: true }));
    expect(branchProblems({ edges: withNext })).toEqual([]);
    const cleared = setWhen(withNext, "c", "b", "");
    expect(cleared.find((x) => x.target === "d")?.otherwise).toBe(false);
  });

  it("leaves two plain arrows alone (the owner picks which is 그 밖에)", () => {
    const edges = setWhen([e("a", "b"), e("a", "c"), e("a", "d")], "a", "b", "짧으면");
    expect(edges.filter((x) => x.otherwise)).toEqual([]);
    const picked = setOtherwise(edges, "a", "c", true);
    expect(picked.find((x) => x.target === "c")).toMatchObject({ otherwise: true, when: "" });
    expect(setOtherwise(picked, "a", "d", true).filter((x) => x.otherwise).map((x) => x.target)).toEqual(["d"]);
    expect(setOtherwise(picked, "a", "c", false).some((x) => x.otherwise)).toBe(false);
  });

  it("clearing one of two conditions never turns the arrow being typed into 그 밖에", () => {
    const two = [e("a", "b", { when: "짧으면" }), e("a", "c", { when: "길면" })];
    for (const typed of ["", "   ", "\u200b"]) {
      const cleared = setWhen(two, "a", "b", typed);
      expect(cleared[0]).toMatchObject({ target: "b", otherwise: false, when: typed });
      expect(branchProblems({ edges: cleared }).length).toBeGreaterThan(0); // saving waits for a condition
    }
  });

  it("invisible characters are not a condition, like on the server", () => {
    expect(whenOf({ when: "\u200b\u202e" })).toBe("");
    expect(whenOf({ when: "고칠\u200b점" })).toBe("고칠 점");
    expect(whenOf({ when: "👩\u200d💻 있으면" })).toBe("👩\u200d💻 있으면");
  });

  it("dropping the last condition turns 그 밖에 back into a plain arrow", () => {
    expect(dropEdge(review, "c", "b")).toEqual([e("a", "b"), e("b", "c"), e("c", "d", { otherwise: false })]);
    expect(tidyBranch(review, "c")).toEqual(review);
  });

  it("points an arrow at another step unless that arrow is there", () => {
    const edges = [e("a", "b"), e("b", "c"), e("c", "b", { when: "x", again: true }), e("c", "a", { when: "y", again: true })];
    expect(retarget(edges, "c", "b", "a")).toEqual(edges);
    expect(retarget(review, "c", "b", "a")[2]).toEqual(e("c", "a", { when: "고칠 점이 있으면", again: true }));
  });
});

describe("mayBeSkipped (🎁 결과물 after a 갈림길)", () => {
  it("is false on a line and with ↩ only", () => {
    expect(mayBeSkipped(nodes("a", "b", "c", "d"), review, "d")).toBe(false);
    expect(mayBeSkipped(nodes("a", "b"), [e("a", "b")], "b")).toBe(false);
    expect(mayBeSkipped(nodes("a"), [], null)).toBe(false);
  });

  it("is true for a step on one path only, false after the paths join", () => {
    const fork = [e("a", "b", { when: "짧으면" }), e("a", "c", { otherwise: true }), e("b", "d"), e("c", "d")];
    expect(mayBeSkipped(nodes("a", "b", "c", "d"), fork, "b")).toBe(true);
    expect(mayBeSkipped(nodes("a", "b", "c", "d"), fork, "d")).toBe(false);
    const tail = [e("a", "b", { when: "짧으면" }), e("a", "c", { otherwise: true }), e("b", "d")];
    expect(mayBeSkipped(nodes("a", "b", "c", "d"), tail, "d")).toBe(true);
    expect(SKIPPABLE_RESULT).toContain("결과물 단계가 갈림길 뒤에 있어서 안 갈 수도 있어요");
  });
});
