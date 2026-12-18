import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Employee } from "@/features/staff";
import type { Approval } from "@/features/work";
import { DOOR, SEAT, inLounge } from "../model/layout";
import { Stage } from "./useDirector";

const emp = (id: number, status: Employee["status"] = "idle", desk = id): Employee => ({
  id, office_id: 1, name: `직원${id}`, role: "QA", persona: "", routine: "", allowed_tools: [], model: "haiku",
  permission_mode: "acceptEdits", desk, status, session_id: null, created_at: "", skin: "#FFFFFF", hair: "#000000",
  hair_style: 0, shirt: "#7CC6FE",
});
const T0 = Date.parse("2026-12-19T03:00:00Z");
const ask = (employee_id: number): Approval => ({
  id: 1, task_id: 1, employee_id, office_id: 1, tool: "Bash", summary: "Bash: npm test", detail: "npm test",
  can_remember: true, rule: "Bash(npm test)", status: "pending", created_at: "2026-12-19T03:00:00",
  expires_at: "2026-12-19T03:10:00", decided_at: null,
});
const none = new Map<number, Approval>();

describe("Stage (the director)", () => {
  let stage: Stage;
  beforeEach(() => {
    vi.useFakeTimers();
    stage = new Stage(() => 0.5);
  });
  afterEach(() => {
    stage.dispose();
    vi.useRealTimers();
  });
  const view = (id: number) => stage.getSnapshot().find((a) => a.emp.id === id)!;

  it("brings a newcomer in from the door, then strolls in the lounge", () => {
    stage.sync([emp(1)], none, T0);
    expect(view(1).pos).toEqual(DOOR);
    vi.advanceTimersByTime(60_000);
    expect(inLounge(view(1).pos)).toBe(true);
  });

  it("sits a worker at their desk and gets them up again when the work ends", () => {
    stage.sync([emp(1, "working", 4)], none, T0);
    expect(view(1).pos).toEqual(SEAT(4));
    expect(view(1).walking).toBe(true);
    vi.advanceTimersByTime(20_000);
    expect(view(1)).toMatchObject({ walking: false, pose: "typing" });
    stage.sync([emp(1, "idle", 4)], none, T0);
    expect(view(1).pose).toBe("stand");
    expect(inLounge(view(1).pos)).toBe(true);
  });

  it("raises a hand for a question, and turns to the door after a minute", () => {
    stage.sync([emp(1, "working", 0)], none, T0);
    vi.advanceTimersByTime(20_000);
    const asking = new Map([[1, ask(1)]]);
    stage.sync([emp(1, "working", 0)], asking, T0 + 1000);
    expect(view(1)).toMatchObject({ pose: "raising", asking: "fresh" });
    const facing = view(1).facingLeft;
    stage.sync([emp(1, "working", 0)], asking, T0 + 61_000);
    expect(view(1).asking).toBe("turned");
    expect(view(1).facingLeft).toBe(DOOR.x < SEAT(0).x);
    expect(typeof facing).toBe("boolean");
    // answered: back to typing
    stage.sync([emp(1, "working", 0)], none, T0 + 62_000);
    expect(view(1)).toMatchObject({ pose: "typing", asking: undefined });
  });

  it("takes people who left off the floor and stops their timers", () => {
    stage.sync([emp(1), emp(2)], none, T0);
    stage.sync([emp(2)], none, T0);
    expect(stage.getSnapshot().map((a) => a.emp.id)).toEqual([2]);
    stage.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not hand out a new snapshot when nothing changed (no render loop)", () => {
    const es = [emp(1, "working")];
    stage.sync(es, none, T0);
    const snap = stage.getSnapshot();
    const listener = vi.fn();
    stage.subscribe(listener);
    stage.sync(es, new Map(), T0); // a new (empty) map each render, as the map passes it
    expect(stage.getSnapshot()).toBe(snap);
    expect(listener).not.toHaveBeenCalled();
  });

  it("keeps a stroll going on unrelated roster updates instead of restarting it", () => {
    stage.sync([emp(1)], none, T0);
    vi.advanceTimersByTime(1500); // walking out of the door
    const target = view(1).pos;
    stage.sync([{ ...emp(1), name: "새이름" }], none, T0);
    expect(view(1).pos).toEqual(target);
    expect(view(1).emp.name).toBe("새이름");
  });
});
