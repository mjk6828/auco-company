import { describe, expect, it } from "vitest";
import type { Task } from "@/features/work";
import type { WorkflowRun } from "../types";
import { askingNodes, canCancel, canHandOff, finalReport, isRunning, needsOwner, newer, nodeTasks, progressOf, runPasses } from "./run";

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
