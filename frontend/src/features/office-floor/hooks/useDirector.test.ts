import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Employee } from "@/features/staff";
import type { Approval } from "@/features/work";
import { BOARD_SPOT, DOOR, MEETING_SEATS, REPORT_SPOT, SEAT, inLounge } from "../model/layout";
import { walkMs } from "../model/choreography";
import { FIRST_FRAME_MS, REPORT_SETTLE_MS, Stage } from "./useDirector";

const emp = (id: number, status: Employee["status"] = "idle", desk = id): Employee => ({
  id, office_id: 1, name: `직원${id}`, role: "QA", role_emoji: "🔍", persona: "", routine: "", allowed_tools: [],
  skills: [], model: "haiku",
  permission_mode: "acceptEdits", desk, is_lead: false, status, session_id: null, created_at: "", skin: "#FFFFFF", hair: "#000000",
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

  it("walks back in when an older roster still lists someone who was walking out", () => {
    stage.sync([emp(1), emp(2)], none, T0);
    vi.advanceTimersByTime(30_000);
    stage.sync([emp(2)], none, T0); // employee_removed
    stage.sync([emp(1), emp(2)], none, T0); // a re-sync that started before the removal comes back late
    vi.advanceTimersByTime(30_000);
    expect(stage.getSnapshot().map((a) => a.emp.id)).toEqual([1, 2]); // floor matches the roster
    expect(view(1).leaving).toBe(false);
    expect(view(1).bubble).toBeUndefined(); // not still saying goodbye
    expect(view(2).bubble).toBeUndefined(); // not greeted as a newcomer
  });

  it("only colleagues resting in the lounge wave, not someone walking or still by their desk", () => {
    stage.sync([emp(1), emp(2, "working", 2), emp(3)], none, T0);
    vi.advanceTimersByTime(30_000);
    stage.sync([emp(1), emp(2, "idle", 2), emp(3)], none, T0); // 2 just finished: standing by the desk
    stage.sync([emp(1), emp(2, "idle", 2), emp(3), emp(4)], none, T0);
    vi.advanceTimersByTime(1000);
    expect(view(1).bubble).toEqual({ text: "👋", tone: "work" });
    expect(view(2).bubble).toBeUndefined();
  });

  it("goes straight to the desk when the next task starts during the report walk", () => {
    stage.sync([emp(1, "working", 0)], none, T0);
    vi.advanceTimersByTime(20_000);
    stage.taskEnded(1, "done");
    stage.sync([emp(1, "idle", 0)], none, T0);
    vi.advanceTimersByTime(REPORT_SETTLE_MS + 500); // on the way to the box
    stage.sync([emp(1, "working", 0)], none, T0);
    vi.advanceTimersByTime(20_000);
    expect(view(1)).toMatchObject({ pos: SEAT(0), pose: "typing" });
  });

  it("lines reporters up at the first free place, also when someone in the middle has left", () => {
    const team = [emp(1, "working", 0), emp(2, "working", 1), emp(3, "working", 2), emp(4, "working", 3)];
    stage.sync(team, none, T0);
    vi.advanceTimersByTime(20_000);
    const idle = (ids: number[]) => team.map((e) => (ids.includes(e.id) ? { ...e, status: "idle" as const } : e));
    for (const id of [1, 2, 3]) stage.taskEnded(id, "done");
    stage.sync(idle([1, 2, 3]), none, T0);
    vi.advanceTimersByTime(REPORT_SETTLE_MS);
    const xs = [1, 2, 3].map((id) => view(id).pos.x);
    expect(new Set(xs).size).toBe(3);
    // 1 is called back to work: its place frees up, and the next reporter takes it rather than 3's
    stage.sync(idle([2, 3]), none, T0);
    stage.taskEnded(4, "done");
    stage.sync(idle([2, 3, 4]), none, T0);
    vi.advanceTimersByTime(REPORT_SETTLE_MS);
    expect(view(4).pos.x).toBe(xs[0]);
  });

  it("ignores a task that ended for someone not on this floor", () => {
    stage.sync([emp(1)], none, T0);
    expect(() => stage.taskEnded(99, "done")).not.toThrow();
    vi.advanceTimersByTime(REPORT_SETTLE_MS);
    expect(stage.getSnapshot().map((a) => a.emp.id)).toEqual([1]);
  });

  describe("small talk", () => {
    const resting = () => {
      stage.sync([emp(1), emp(2)], none, T0);
      vi.advanceTimersByTime(9000); // both walked in (~8s) and are resting in the lounge (rng 0.5: same spot)
    };

    it("lets two resting colleagues meet and swap emoji", () => {
      resting();
      stage.maybeChat(T0);
      vi.advanceTimersByTime(100);
      const a = view(1);
      const b = view(2);
      expect(Math.abs(a.pos.x - b.pos.x)).toBe(60);
      vi.advanceTimersByTime(2000);
      expect([view(1).bubble, view(2).bubble].some((x) => x !== undefined)).toBe(true);
    });

    it("stops the partner too when one leaves the company", () => {
      resting();
      stage.maybeChat(T0);
      stage.sync([emp(2)], none, T0);
      for (let t = 0; t < 60; t++) {
        vi.advanceTimersByTime(200);
        expect(view(2).bubble).toBeUndefined();
      }
    });

    it("stops a chat where they stand when motion is reduced", () => {
      resting();
      stage.maybeChat(T0);
      vi.advanceTimersByTime(300); // on the way to each other
      stage.setReduced(true);
      const at = [view(1).pos, view(2).pos];
      expect(view(1)).toMatchObject({ walking: false, dur: 0 });
      vi.advanceTimersByTime(30_000);
      expect([view(1).pos, view(2).pos]).toEqual(at);
      expect([view(1).bubble, view(2).bubble]).toEqual([undefined, undefined]);
    });

    it("finishes a walk at once when motion is reduced (no gliding)", () => {
      stage.sync([emp(1, "working", 0)], none, T0);
      vi.advanceTimersByTime(FIRST_FRAME_MS + 500); // walking in from the door
      expect(view(1).walking).toBe(true);
      stage.setReduced(true);
      expect(view(1)).toMatchObject({ walking: false, dur: 0, pos: SEAT(0), pose: "typing" });
    });

    it("stops the partner too when one is called to work", () => {
      resting();
      stage.maybeChat(T0);
      stage.sync([emp(1, "working", 1), emp(2)], none, T0);
      // the partner never says a line to nobody
      for (let t = 0; t < 60; t++) {
        vi.advanceTimersByTime(200);
        expect(view(2).bubble).toBeUndefined();
      }
      vi.advanceTimersByTime(30_000);
      expect(view(1).pose).toBe("typing");
    });

    it("does not chat with less motion, and nobody walks", () => {
      stage.setReduced(true);
      stage.sync([emp(1), emp(2)], none, T0);
      vi.advanceTimersByTime(FIRST_FRAME_MS + 5000);
      const spot = view(1).pos;
      expect(view(1)).toMatchObject({ walking: false, dur: 0 });
      stage.maybeChat(T0);
      vi.advanceTimersByTime(60_000);
      expect(view(1).pos).toEqual(spot); // stays put instead of hopping about
      expect(view(1).bubble).toBeUndefined();
    });

    it("reports with a ✅ in place instead of walking to the box, with less motion", () => {
      stage.setReduced(true);
      stage.sync([emp(1, "working", 0)], none, T0);
      vi.advanceTimersByTime(1000);
      stage.taskEnded(1, "done");
      stage.sync([emp(1, "idle", 0)], none, T0);
      vi.advanceTimersByTime(REPORT_SETTLE_MS);
      expect(view(1).bubble).toEqual({ text: "✅ 끝났어요!", tone: "done" });
      expect(view(1).pos).not.toEqual(REPORT_SPOT);
    });

    it("starts strolling again when motion is turned back on", () => {
      stage.dispose();
      let i = 0;
      stage = new Stage(() => [0.1, 0.9, 0.4, 0.7, 0.3][i++ % 5]); // different spots each time
      stage.setReduced(true);
      stage.sync([emp(1)], none, T0);
      vi.advanceTimersByTime(30_000);
      const spot = view(1).pos;
      stage.setReduced(false);
      const seen = new Set<string>();
      for (let t = 0; t < 30; t++) {
        vi.advanceTimersByTime(1000);
        seen.add(`${view(1).pos.x},${view(1).pos.y}`);
      }
      expect(seen.size).toBeGreaterThan(1); // moving about again
      expect(seen.has(`${spot.x},${spot.y}`) && seen.size === 1).toBe(false);
    });
  });

  describe("meetings", () => {
    const seats = (...pairs: [number, number][]) => new Map(pairs);

    it("gathers the lead (via the board) and the invited in the meeting room, then lets them go", () => {
      stage.sync([emp(1), emp(2), emp(3)], none, T0);
      vi.advanceTimersByTime(60_000);
      stage.sync([emp(1, "working"), emp(2), emp(3)], none, T0, seats([1, 0], [2, 1]));
      vi.advanceTimersByTime(60_000);
      expect(view(1).pos).toEqual(MEETING_SEATS[0]);
      expect(view(2).pos).toEqual(MEETING_SEATS[1]);
      expect(inLounge(view(3).pos)).toBe(true); // not invited
      stage.sync([emp(1), emp(2), emp(3)], none, T0);
      vi.advanceTimersByTime(60_000);
      expect(inLounge(view(1).pos)).toBe(true);
    });

    it("the lead stops at the board on the way", () => {
      stage.sync([emp(1)], none, T0);
      vi.advanceTimersByTime(60_000);
      stage.sync([emp(1, "working")], none, T0, seats([1, 0]));
      let atBoard = false;
      for (let t = 0; t < 30_000; t += 100) {
        vi.advanceTimersByTime(100);
        if (view(1).pos.x === BOARD_SPOT.x && view(1).pos.y === BOARD_SPOT.y) atBoard = true;
      }
      expect(atBoard).toBe(true);
    });

    it("shows a short speech bubble for someone on the floor and ignores strangers", () => {
      stage.sync([emp(1)], none, T0);
      stage.spoke(1, "아주 ".repeat(40));
      expect(view(1).bubble?.text.startsWith("🗣️ ")).toBe(true);
      expect(view(1).bubble!.text.length).toBeLessThanOrEqual("🗣️ ".length + 60);
      expect(() => stage.spoke(99, "x")).not.toThrow();
    });

    it("hands work out desk by desk, skipping people who are gone; nothing if the lead is gone", () => {
      stage.sync([emp(1, "idle", 0), emp(2, "idle", 3)], none, T0);
      vi.advanceTimersByTime(60_000);
      stage.handoff(1, [2, 7]);
      let byDesk = false;
      for (let t = 0; t < 30_000; t += 100) {
        vi.advanceTimersByTime(100);
        if (view(1).pos.x === SEAT(3).x + 44) byDesk = true;
      }
      expect(byDesk).toBe(true);
      expect(() => stage.handoff(42, [2])).not.toThrow();
    });

    it("a relay step's runner carries the result to the next desk instead of the report box", () => {
      stage.sync([emp(1, "working", 0), emp(2, "idle", 3)], none, T0);
      vi.advanceTimersByTime(60_000);
      // the task and relay messages come before the roster says they stopped working
      stage.taskEnded(1, "done");
      stage.relayPass(1, 2);
      vi.advanceTimersByTime(100);
      stage.sync([emp(1, "idle", 0), emp(2, "working", 3)], none, T0 + 60_000);
      let byDesk = false;
      let atBox = false;
      for (let t = 0; t < 30_000; t += 100) {
        vi.advanceTimersByTime(100);
        if (view(1).pos.x === SEAT(3).x + 44) byDesk = true;
        if (view(1).pos.y === REPORT_SPOT.y && view(1).pos.x >= REPORT_SPOT.x && view(1).pos.x <= REPORT_SPOT.x + 52)
          atBox = true;
      }
      expect(byDesk).toBe(true);
      expect(atBox).toBe(false); // the report walk was called off
      expect(() => stage.relayPass(42, 2)).not.toThrow();
    });

    it("with less motion, a relay pass is only a bubble", () => {
      stage.setReduced(true);
      stage.sync([emp(1, "idle", 0), emp(2, "idle", 3)], none, T0);
      vi.advanceTimersByTime(60_000);
      const before = view(1).pos;
      stage.relayPass(1, 2);
      vi.advanceTimersByTime(REPORT_SETTLE_MS + 10);
      expect(view(1).bubble?.text).toBe("📄 이어서 부탁해요!");
      vi.advanceTimersByTime(5_000);
      expect(view(1).pos).toEqual(before);
    });

    it("with less motion, jumps to the seat instead of walking", () => {
      stage.sync([emp(1)], none, T0);
      vi.advanceTimersByTime(60_000);
      stage.setReduced(true);
      stage.sync([emp(1, "working")], none, T0, seats([1, 0]));
      vi.advanceTimersByTime(3_000);
      expect(view(1)).toMatchObject({ pos: MEETING_SEATS[0], walking: false });
    });
  });
});

