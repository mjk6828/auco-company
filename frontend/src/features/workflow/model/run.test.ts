import { describe, expect, it } from "vitest";
import type { Task } from "@/features/work";
import type { WorkflowRun } from "../types";
import type { PathChoice } from "../types";
import {
  askingNodes,
  canCancel,
  canHandOff,
  choiceLine,
  choicesAt,
  finalReport,
  isRunning,
  needsOwner,
  newer,
  nodeTasks,
  ownerPicks,
  pathLabel,
  progressOf,
  roundsOf,
  runPasses,
  statusLook,
  stepNames,
} from "./run";

function run(states: Record<string, WorkflowRun["states"][string]>, status: WorkflowRun["status"] = "running", version = 1): WorkflowRun {
  const node = (id: string, who: number) => ({ id, employee_id: who, prompt: id, confirm: false, x: 0, y: 0 });
  return {
    id: 1,
    office_id: 1,
    workflow_id: 1,
    title: "t",
    nodes: [node("a", 1), node("b", 2), node("c", 3), node("d", 4)],
    edges: [
      { source: "a", target: "b" },
      { source: "a", target: "c" },
      { source: "b", target: "d" },
      { source: "c", target: "d" },
    ],
    inputs: {},
    states,
    status,
    schedule_id: null,
    failure: null,
    version,
    created_at: "",
    updated_at: "",
  };
}

describe("run", () => {
  it("knows what the owner can do", () => {
    const r = run({ a: "done", b: "waiting", c: "failed", d: "pending" }, "failed");
    expect(needsOwner(r)).toBe(true);
    expect(canCancel(r)).toBe(true);
    expect(canHandOff(r, "b")).toBe(true);
    expect(canHandOff(r, "a")).toBe(false);
    expect(canHandOff({ ...r, status: "cancelled" }, "b")).toBe(false);
    expect(needsOwner(run({ a: "running", b: "pending", c: "pending", d: "pending" }))).toBe(false);
  });

  it("picks the newer of two copies", () => {
    const a = run({ a: "running", b: "pending", c: "pending", d: "pending" }, "running", 2);
    const b = { ...a, version: 3 };
    expect(newer(a, b)).toBe(b);
    expect(newer(b, a)).toBe(b);
    expect(newer(null, a)).toBe(a);
  });

  it("finds a node's tries", () => {
    const t = (id: number, node: string) => ({ id, node_id: node }) as Task;
    expect(nodeTasks([t(1, "a"), t(2, "b"), t(3, "a")], "a").map((x) => x.id)).toEqual([1, 3]);
  });

  it("finds the lead's final report: a report that is no node", () => {
    const t = (id: number, node: string | null, kind = "workflow") => ({ id, node_id: node, kind }) as Task;
    expect(finalReport([t(1, "a"), t(2, null, "report"), t(3, null, "report")])?.id).toBe(3);
    expect(finalReport([t(1, "a"), t(4, "a", "report")])).toBeUndefined();
  });

  it("passes the 📄 when nodes start, only for runs seen before", () => {
    const seen = new Map<number, Record<string, string>>();
    expect(runPasses(seen, run({ a: "running", b: "pending", c: "pending", d: "pending" }))).toEqual([]);
    expect(runPasses(seen, run({ a: "done", b: "running", c: "running", d: "pending" }))).toEqual([
      { from: 1, to: 2 },
      { from: 1, to: 3 },
    ]);
    expect(runPasses(seen, run({ a: "done", b: "done", c: "running", d: "pending" }))).toEqual([]);
    expect(runPasses(seen, run({ a: "done", b: "done", c: "done", d: "running" }))).toEqual([{ from: 3, to: 4 }]);
    // a retried node is a new try: the 📄 is brought again
    expect(runPasses(seen, run({ a: "done", b: "done", c: "failed", d: "pending" }, "failed"))).toEqual([]);
    expect(runPasses(seen, run({ a: "done", b: "done", c: "running", d: "pending" }))).toEqual([{ from: 1, to: 3 }]);
    expect(runPasses(seen, run({ a: "done", b: "done", c: "running", d: "pending" }, "cancelled"))).toEqual([]);
    const late = new Map<number, Record<string, string>>();
    expect(runPasses(late, run({ a: "done", b: "running", c: "running", d: "pending" }))).toEqual([]);
  });

  it("🏃 running: only flowing runs; progress counts finished nodes, who works now and ✋ checks", () => {
    expect(isRunning(run({ a: "running" }))).toBe(true);
    expect(isRunning(run({ a: "waiting" }, "waiting"))).toBe(false);
    expect(isRunning(run({ a: "failed" }, "failed"))).toBe(false);
    expect(progressOf(run({ a: "done", b: "running", c: "waiting", d: "pending" }))).toEqual({
      done: 1,
      total: 4,
      working: [2],
      waiting: 1,
    });
    const same = run({ a: "done", b: "running", c: "running", d: "pending" });
    same.nodes[2] = { ...same.nodes[2], employee_id: 2 };
    expect(progressOf(same).working).toEqual([2]);
    same.nodes[1] = { ...same.nodes[1], employee_id: null };
    expect(progressOf(same).working).toEqual([2]);
  });

  it("finds the nodes whose employee waits for an approval in this run", () => {
    const t = (id: number, node: string | null) => ({ id, node_id: node }) as Task;
    const tasks = [t(1, "a"), t(2, "b"), t(3, null)];
    expect([...askingNodes(tasks, [{ task_id: 2 }, { task_id: 3 }, { task_id: 99 }])]).toEqual(["b"]);
    expect(askingNodes(tasks, []).size).toBe(0);
  });
});

describe("🔀 갈림길 in a run", () => {
  const names = new Map([
    ["a", "하나"],
    ["b", "토리"],
  ]);
  const choice = (more: Partial<PathChoice>): PathChoice => ({
    node: "a",
    source: "a",
    target: "b",
    again: false,
    when: "",
    otherwise: false,
    by: "app",
    reason: "",
    at: "",
    ...more,
  });

  it("counts 안 감 as over and a pick as waiting", () => {
    const p = progressOf(run({ a: "pick", b: "passed", c: "done", d: "pending" }, "waiting"));
    expect(p).toMatchObject({ done: 2, total: 4, waiting: 1 });
  });

  it("names steps by employee, with the number when one has more steps", () => {
    const r = run({});
    const same = { ...r, nodes: r.nodes.map((n) => ({ ...n, employee_id: n.id === "d" ? 1 : n.employee_id })) };
    const nameOf = (id: number | null) => ["", "하나", "토리", "별이"][id ?? 0];
    expect([...stepNames(same, nameOf)]).toEqual([
      ["a", "하나(1번째)"],
      ["b", "토리"],
      ["c", "별이"],
      ["d", "하나(4번째)"],
    ]);
  });

  it("labels the paths to pick from, with ↩ rounds used", () => {
    expect(pathLabel({ source: "a", target: "b", when: "자료가 충분하면" }, names)).toBe("'자료가 충분하면' → 토리");
    expect(pathLabel({ source: "a", target: "b", otherwise: true }, names)).toBe("그 밖에 → 토리");
    expect(pathLabel({ source: "a", target: "b", when: "고칠 점이 있으면", again: true }, names, 1)).toBe(
      "↩ '고칠 점이 있으면' → 토리부터 다시 (1/2번 했어요)",
    );
    expect(roundsOf({ rounds: { "a>b": 1 } }, { source: "a", target: "b" })).toBe(1);
    expect(roundsOf({}, { source: "a", target: "b" })).toBe(0);
  });

  it("writes one 🔀 line per pick (the reason is shown apart, as text)", () => {
    expect(choiceLine(choice({ when: "고칠 점이 있으면", again: true, reason: "수치 확인" }), names)).toBe(
      "🔀 하나 → '고칠 점이 있으면' ↩ 토리 · 앱이 골랐어요",
    );
    expect(choiceLine(choice({ otherwise: true, by: "owner" }), names)).toBe("🔀 하나 → 그 밖에 → 토리 · 직접 골랐어요");
    expect(choiceLine(choice({ target: null, by: "owner" }), names)).toBe("🔀 하나 → 다시 하지 않고 넘어갔어요 · 직접 골랐어요");
    const r = { choices: [choice({}), choice({ node: "b", source: "b" })] };
    expect(choicesAt(r, "b")).toHaveLength(1);
    expect(choicesAt({}, "a")).toEqual([]);
  });

  it("says a run waits for a pick, not a ✋ check", () => {
    const paths = [{ source: "a", target: "b", when: "x", otherwise: false, again: false }];
    const r = run({ a: "pick", b: "pending", c: "pending", d: "pending" }, "waiting");
    expect(statusLook({ ...r, choosing: [{ node: "a", by: "owner", paths, can_go_on: false }] }).label).toBe("🙋 길 골라 주세요");
    expect(statusLook(r).label).toBe("✋ 확인 기다림");
    const both = run({ a: "pick", b: "waiting", c: "pending", d: "pending" }, "waiting");
    expect(statusLook({ ...both, choosing: [{ node: "a", by: "owner", paths, can_go_on: false }] }).label).toBe("✋ 확인 기다림");
  });

  it("says 🙋 골라 주세요 while a step waits for the owner's pick", () => {
    const r = run({ a: "waiting", b: "pending", c: "pending", d: "pending" }, "waiting");
    expect(statusLook(r).label).toBe("✋ 확인 기다림");
    expect(statusLook({ ...r, nodes: r.nodes.map((n) => ({ ...n, choose: n.id === "a" })) }).label).toBe("🙋 골라 주세요");
    expect(statusLook({ ...r, nodes: r.nodes.map((n) => ({ ...n, choose: n.id === "b" })) }).label).toBe("✋ 확인 기다림");
  });

  it("finds the picks waiting for the owner", () => {
    const paths = [{ source: "a", target: "b", when: "x", otherwise: false, again: false }];
    const choosing = [
      { node: "a", by: "app" as const, paths, can_go_on: false },
      { node: "c", by: "owner" as const, paths, can_go_on: true },
    ];
    expect(ownerPicks({ choosing }).map((c) => c.node)).toEqual(["c"]);
    expect(ownerPicks({})).toEqual([]);
  });
});
