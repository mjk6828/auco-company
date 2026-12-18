import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Employee } from "@/features/staff";
import type { Approval } from "@/features/work";
import { DOOR, REPORT_SPOT, SEAT, inLounge } from "../model/layout";
import { walkMs } from "../model/choreography";
import { FIRST_FRAME_MS, REPORT_SETTLE_MS, Stage } from "./useDirector";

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
    expect(view(1)).toMatchObject({ pos: DOOR, walking: false }); // drawn at the door first, so the walk in shows
    vi.advanceTimersByTime(FIRST_FRAME_MS);
    expect(view(1)).toMatchObject({ pos: SEAT(4), walking: true });
    vi.advanceTimersByTime(20_000);
    expect(view(1)).toMatchObject({ walking: false, pose: "typing" });
    stage.sync([emp(1, "idle", 4)], none, T0);
    expect(view(1)).toMatchObject({ pose: "stand", pos: SEAT(4) }); // up, a moment by the desk
    vi.advanceTimersByTime(REPORT_SETTLE_MS + 300);
    expect(inLounge(view(1).pos)).toBe(true);
  });

  it("raises a hand for a question, and turns to the door after a minute", () => {
    stage.sync([emp(1, "working", 0)], none, T0);
    vi.advanceTimersByTime(20_000);
    const asking = new Map([[1, ask(1)]]);
    stage.sync([emp(1, "working", 0)], asking, T0 + 1000);
    expect(view(1)).toMatchObject({ pose: "raising", asking: "fresh" });
    stage.sync([emp(1, "working", 0)], asking, T0 + 61_000);
    expect(view(1).asking).toBe("turned");
    expect(view(1).facingLeft).toBe(DOOR.x < SEAT(0).x);
    // answered: back to typing
    stage.sync([emp(1, "working", 0)], none, T0 + 62_000);
    expect(view(1)).toMatchObject({ pose: "typing", asking: undefined });
  });

  it("keeps walking from where they are when a walk is cut short (a question on the way to the desk)", () => {
    stage.sync([emp(1)], none, T0);
    vi.advanceTimersByTime(60_000); // resting in the lounge
    stage.sync([emp(1, "working", 0)], none, T0);
    vi.advanceTimersByTime(1000);
    stage.sync([emp(1, "working", 0)], new Map([[1, ask(1)]]), T0);
    // still walking to the desk, hand up only once there
    expect(view(1)).toMatchObject({ walking: true, pos: SEAT(0) });
    expect(view(1).dur).toBeLessThan(walkMs(DOOR, SEAT(0)) + 10_000);
    vi.advanceTimersByTime(20_000);
    expect(view(1)).toMatchObject({ walking: false, pose: "raising" });
  });

  it("answered while still on the way: keeps walking, then sits and types", () => {
    stage.sync([emp(1)], none, T0);
    vi.advanceTimersByTime(60_000);
    stage.sync([emp(1, "working", 0)], new Map([[1, ask(1)]]), T0);
    vi.advanceTimersByTime(500);
    stage.sync([emp(1, "working", 0)], none, T0);
    expect(view(1)).toMatchObject({ walking: true, pose: "stand" }); // not "seated" while gliding
    vi.advanceTimersByTime(20_000);
    expect(view(1)).toMatchObject({ walking: false, pose: "typing", pos: SEAT(0) });
  });

  it("moves to the new desk when the desk changes during work", () => {
    stage.sync([emp(1, "working", 0)], none, T0);
    vi.advanceTimersByTime(20_000);
    stage.sync([emp(1, "working", 5)], none, T0);
    vi.advanceTimersByTime(20_000);
    expect(view(1)).toMatchObject({ pos: SEAT(5), pose: "typing" });
  });

  it("lets an employee in error stroll the lounge like anyone resting", () => {
    stage.sync([emp(1, "error")], none, T0);
    vi.advanceTimersByTime(60_000);
    expect(inLounge(view(1).pos)).toBe(true);
  });

  it("walks someone who left out of the door with a goodbye, then takes them off the floor", () => {
    stage.sync([emp(1), emp(2)], none, T0);
    vi.advanceTimersByTime(30_000);
    stage.sync([emp(2)], none, T0);
    expect(view(1)).toMatchObject({ leaving: true, bubble: { text: "👋 그동안 고마웠어요" } });
    vi.advanceTimersByTime(1000);
    expect(view(1).pos).toEqual(DOOR);
    vi.advanceTimersByTime(30_000);
    expect(stage.getSnapshot().map((a) => a.emp.id)).toEqual([2]);
  });

  it("does not let anything interrupt a goodbye", () => {
    stage.sync([emp(1)], none, T0);
    vi.advanceTimersByTime(30_000);
    stage.sync([], none, T0);
    stage.taskEnded(1, "done");
    vi.advanceTimersByTime(REPORT_SETTLE_MS + 100);
    expect(view(1).leaving).toBe(true);
    expect(view(1).pos).toEqual(DOOR);
  });

  it("stops every timer on dispose", () => {
    stage.sync([emp(1), emp(2, "working")], none, T0);
    stage.taskEnded(2, "done");
    stage.sync([emp(2, "working")], none, T0);
    stage.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("has resting colleagues wave at someone new, but nobody waves at the people already there", () => {
    stage.sync([emp(1), emp(2)], none, T0);
    expect(stage.getSnapshot().every((a) => a.bubble === undefined)).toBe(true);
    vi.advanceTimersByTime(30_000);
    stage.sync([emp(1), emp(2), emp(3)], none, T0);
    vi.advanceTimersByTime(1000);
    for (const id of [1, 2]) expect(view(id)).toMatchObject({ pose: "raising", bubble: { text: "👋" } });
    expect(view(3).bubble).toBeUndefined();
  });

  it("sends someone whose task ended to the report box", () => {
    stage.sync([emp(1, "working", 0)], none, T0);
    vi.advanceTimersByTime(20_000);
    stage.taskEnded(1, "done");
    stage.sync([emp(1, "idle", 0)], none, T0); // the status arrives around the same time
    vi.advanceTimersByTime(REPORT_SETTLE_MS - 1);
    const from = view(1).pos;
    expect(from).toEqual(SEAT(0)); // stood by the desk instead of heading off to the lounge first
    vi.advanceTimersByTime(1);
    expect(view(1).pos).toEqual(REPORT_SPOT);
    vi.advanceTimersByTime(walkMs(from, REPORT_SPOT) + 10); // arrived
    expect(view(1).bubble).toEqual({ text: "✅ 끝났어요!", tone: "done" });
    expect(view(1).drop).toBe(1);
    vi.advanceTimersByTime(10_000);
    expect(inLounge(view(1).pos) || view(1).walking).toBe(true); // back to strolling
  });

  it("only shows a ✅ at the desk when the next task already started", () => {
    stage.sync([emp(1, "working", 0)], none, T0);
    vi.advanceTimersByTime(20_000);
    stage.taskEnded(1, "failed"); // status stays working: the next task is running
    vi.advanceTimersByTime(REPORT_SETTLE_MS);
    expect(view(1)).toMatchObject({ pos: SEAT(0), pose: "typing", bubble: { text: "😥 잘 안 됐어요…" } });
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
