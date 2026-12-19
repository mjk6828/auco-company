import { describe, expect, it } from "vitest";
import type { Relay } from "@/features/relay";
import { relayPass } from "./relayPass";

const relay = (patch: Partial<Relay>): Relay => ({
  id: 1,
  office_id: 1,
  title: "",
  steps: [1, 2, 3].map((employee_id) => ({ employee_id, prompt: "" })),
  confirm_each: false,
  status: "running",
  at: 0,
  failure: null,
  created_at: "",
  updated_at: "",
  ...patch,
});

describe("relayPass", () => {
  it("passes when a relay moves to its next step, once", () => {
    const seen = new Map<number, number>();
    expect(relayPass(seen, relay({}))).toBeNull(); // started: nobody to pass from
    expect(relayPass(seen, relay({ at: 1 }))).toEqual({ from: 1, to: 2 });
    expect(relayPass(seen, relay({ at: 1 }))).toBeNull(); // the same step again (a task change, a retry)
    expect(relayPass(seen, relay({ at: 2 }))).toEqual({ from: 2, to: 3 });
  });

  it("does not pass while waiting, stopped or ended", () => {
    const seen = new Map<number, number>();
    for (const status of ["waiting", "failed", "done", "cancelled"] as const)
      expect(relayPass(seen, relay({ id: 2, at: 1, status }))).toBeNull();
    expect(relayPass(seen, relay({ id: 2, at: 1 }))).toBeNull(); // retry of step 2 after it stopped there
  });

  it("only notes a relay first heard of later on (the page opened after it started)", () => {
    const seen = new Map<number, number>();
    expect(relayPass(seen, relay({ at: 1 }))).toBeNull();
    expect(relayPass(seen, relay({ at: 2 }))).toEqual({ from: 2, to: 3 });
  });

  it("passes on a hand-off after waiting", () => {
    const seen = new Map<number, number>();
    relayPass(seen, relay({ status: "waiting" }));
    expect(relayPass(seen, relay({ at: 1 }))).toEqual({ from: 1, to: 2 });
  });
});
