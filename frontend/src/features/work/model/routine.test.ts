import { describe, expect, it } from "vitest";
import type { Task } from "../types";
import { activeRoutine } from "./routine";

const task = (id: number, kind: Task["kind"], status: Task["status"]): Task => ({
  id, office_id: 1, employee_id: 1, prompt: "", kind, status, result: null, cost_usd: null,
  created_at: "", started_at: null, finished_at: null, relay_id: null, relay_step: null, run_id: null, node_id: null,
});

describe("activeRoutine", () => {
  it("finds a queued or running routine", () => {
    expect(activeRoutine([task(1, "routine", "done"), task(2, "routine", "queued")])?.id).toBe(2);
    expect(activeRoutine([task(3, "routine", "running")])?.id).toBe(3);
  });
  it("ignores orders and finished routines", () => {
    expect(activeRoutine([task(1, "order", "running"), task(2, "routine", "failed"), task(3, "routine", "cancelled")])).toBeUndefined();
  });
});
