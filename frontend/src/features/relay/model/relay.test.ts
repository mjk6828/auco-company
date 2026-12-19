import { describe, expect, it } from "vitest";
import type { Task } from "@/features/work";
import type { Relay } from "../types";
import {
  MAX_STEPS,
  addStep,
  applyRelay,
  canRetry,
  draftFrom,
  draftProblem,
  finalReport,
  emptyDraft,
  mergeSnapshot,
  moveStep,
  needsOwner,
  newer,
  removeStep,
  setStep,
  stepState,
  stepTask,
} from "./relay";

const relay = (id: number, patch: Partial<Relay> = {}): Relay => ({
  id,
  office_id: 1,
  title: "점검",
  steps: [
    { employee_id: 1, prompt: "보기" },
    { employee_id: 2, prompt: "고치기" },
  ],
  confirm_each: false,
  status: "running",
  at: 0,
  failure: null,
  created_at: "",
  updated_at: "",
  ...patch,
});

const task = (id: number, step: number, status: Task["status"], relayId = 1): Task => ({
  id, office_id: 1, employee_id: 1, prompt: "", kind: "relay", status, result: null, cost_usd: null,
  created_at: "", started_at: null, finished_at: null, relay_id: relayId, relay_step: step, issue_id: null,
});

describe("list", () => {
  it("keeps the newest first and applies live updates over a snapshot", () => {
    const list = applyRelay([relay(1), relay(3)], relay(2));
    expect(list.map((r) => r.id)).toEqual([3, 2, 1]);
    expect(applyRelay(list, relay(2, { status: "done" })).find((r) => r.id === 2)?.status).toBe("done");
    expect(mergeSnapshot([relay(1)], [relay(1, { at: 1 }), relay(4)]).map((r) => [r.id, r.at])).toEqual([[4, 0], [1, 1]]);
  });

  it("knows what waits for the owner", () => {
    expect(needsOwner(relay(1, { status: "waiting" }))).toBe(true);
    expect(needsOwner(relay(1, { status: "failed" }))).toBe(true);
    expect(needsOwner(relay(1))).toBe(false);
  });
});

describe("the form", () => {
  it("starts with two steps for the first two employees", () => {
    expect(emptyDraft([7, 8, 9]).steps.map((s) => s.employee_id)).toEqual([7, 8]);
    expect(emptyDraft([7]).steps.map((s) => s.employee_id)).toEqual([7, 0]);
  });

  it("adds, removes and moves steps within the limits", () => {
    let d = emptyDraft([1, 2]);
    expect(removeStep(d, 0)).toBe(d); // two is the least
    for (let i = 0; i < 10; i++) d = addStep(d);
    expect(d.steps).toHaveLength(MAX_STEPS);
    d = setStep(d, 0, { prompt: "첫째" });
    d = moveStep(d, 0, 1);
    expect(d.steps[1].prompt).toBe("첫째");
    expect(moveStep(d, 0, -1)).toBe(d);
    expect(removeStep(d, 1).steps.some((s) => s.prompt === "첫째")).toBe(false);
  });

  it("says what is missing", () => {
    const d = emptyDraft([1, 2]);
    expect(draftProblem(d, [1, 2])).toBe("1단계에 할 일을 적어 주세요.");
    const filled = setStep(setStep(d, 0, { prompt: "a" }), 1, { prompt: "b" });
    expect(draftProblem(filled, [1, 2])).toBeNull();
    expect(draftProblem(filled, [1])).toBe("2단계 직원을 골라 주세요.");
    expect(draftProblem(setStep(filled, 1, { prompt: "가".repeat(4001) }), [1, 2])).toContain("4000자");
    expect(draftProblem({ ...filled, title: "가".repeat(81) }, [1, 2])).toContain("80자");
  });

  it("runs a relay again with the same steps, minus who left", () => {
    const d = draftFrom(relay(1, { confirm_each: true }), [2, 3]);
    expect(d.steps).toEqual([{ employee_id: 0, prompt: "보기" }, { employee_id: 2, prompt: "고치기" }]);
    expect(d.confirm_each).toBe(true);
  });
});

describe("steps", () => {
  it("uses the latest try of a step", () => {
    const tasks = [task(1, 0, "done"), task(2, 1, "failed"), task(3, 1, "running"), task(4, 1, "done", 9)];
    expect(stepTask(tasks, 1, 1)?.id).toBe(3);
    const r = relay(1, { at: 1 });
    expect([0, 1].map((i) => stepState(r, tasks, i))).toEqual(["done", "running"]);
  });

  it("a step started again does not show its old try", () => {
    const tasks = [task(1, 0, "done"), task(2, 1, "failed")];
    expect(stepState(relay(1, { at: 1, status: "failed" }), tasks, 1)).toBe("failed");
    expect(stepState(relay(1, { at: 1, status: "running" }), tasks, 1)).toBe("queued");
  });

  it("knows the newer snapshot and when a retry can work", () => {
    const old = relay(1, { updated_at: "2026-12-19T01:00:00Z" });
    const fresh = relay(1, { updated_at: "2026-12-19T01:00:05Z", at: 1 });
    expect(newer(old, fresh)?.at).toBe(1);
    expect(newer(fresh, old)?.at).toBe(1);
    expect(newer(undefined, old)).toBe(old);
    const failed = relay(1, { status: "failed", at: 1 });
    expect(canRetry(failed, [2])).toBe(true);
    expect(canRetry(failed, [1])).toBe(false);
    expect(canRetry(relay(1), [1, 2])).toBe(false);
  });

  it("shows steps without a task as to do, or skipped once cancelled", () => {
    expect(stepState(relay(1), [], 1)).toBe("todo");
    expect(stepState(relay(1, { status: "cancelled" }), [], 1)).toBe("skipped");
  });
});

describe("finalReport", () => {
  it("is the relay's report task, not a step", () => {
    const report = { ...task(9, 0, "done"), kind: "report" as const, relay_step: null };
    expect(finalReport([task(1, 0, "done"), report, { ...report, id: 10, relay_id: 2 }], 1)?.id).toBe(9);
    expect(finalReport([task(1, 0, "done")], 1)).toBeUndefined();
  });
});
