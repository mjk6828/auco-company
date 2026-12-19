import { describe, expect, it } from "vitest";
import type { Schedule } from "../types";
import {
  daysLabel,
  emptySchedule,
  missingBlanks,
  nextOf,
  scheduleProblem,
  schedulesOf,
  toggleDay,
  upsertSchedule,
  whenLabel,
} from "./schedule";

const schedule = (id: number, patch: Partial<Schedule> = {}): Schedule => ({
  id, office_id: 1, workflow_id: 1, days: [0], at: "09:00", label: "월 09:00", inputs: {}, enabled: true,
  next_at: null, last_at: null, last_run_id: null, last_note: null, version: 1, ...patch,
});

describe("schedule", () => {
  it("says days like the server", () => {
    expect(daysLabel([6, 5, 4, 3, 2, 1, 0])).toBe("매일");
    expect(daysLabel([4, 3, 2, 1, 0])).toBe("평일");
    expect(daysLabel([6, 5])).toBe("주말");
    expect(daysLabel([3, 0])).toBe("월·목");
    expect(toggleDay([0, 3], 3)).toEqual([0]);
    expect(toggleDay([3], 1)).toEqual([1, 3]);
  });

  it("checks a draft before sending", () => {
    const d = emptySchedule(["주제"]);
    expect(scheduleProblem(d, ["주제"])).toBe("빈칸 '주제'의 값을 채워 주세요.");
    expect(scheduleProblem({ ...d, enabled: false }, ["주제"])).toBeNull(); // a turned-off one may wait
    expect(scheduleProblem({ ...d, inputs: { 주제: "날씨" } }, ["주제"])).toBeNull();
    expect(scheduleProblem({ ...d, days: [] }, [])).toBe("요일을 하나 이상 골라 주세요.");
    expect(scheduleProblem({ ...d, at: "09:03" }, [])).toBe("시각은 5분 단위로 정해 주세요.");
    expect(scheduleProblem({ ...d, at: "" }, [])).toBe("시각을 정해 주세요.");
  });

  it("finds blanks a changed picture has no value for", () => {
    expect(missingBlanks(schedule(1, { inputs: { 주제: "날씨" } }), ["주제", "장소"])).toEqual(["장소"]);
  });

  it("picks the soonest turned-on schedule and keeps the newer copy", () => {
    const list = [
      schedule(1, { next_at: "2026-12-22T00:00:00Z" }),
      schedule(2, { next_at: "2026-12-21T00:00:00Z", enabled: false }),
      schedule(3, { next_at: "2026-12-21T12:00:00Z" }),
      schedule(4, { workflow_id: 2 }),
    ];
    expect(nextOf(list)?.id).toBe(3);
    expect(schedulesOf(list, 1).map((s) => s.id)).toEqual([1, 2, 3]);
    const newer = schedule(1, { version: 3, at: "10:00" });
    expect(upsertSchedule(list, newer)[0].at).toBe("10:00");
    expect(upsertSchedule([newer], schedule(1, { version: 2 }))[0].version).toBe(3);
    expect(upsertSchedule([], newer)).toEqual([newer]);
  });

  it("says when in words", () => {
    const now = new Date(2026, 11, 19, 12, 0);
    expect(whenLabel(new Date(2026, 11, 19, 15, 0).toISOString(), now)).toMatch(/^오늘 /);
    expect(whenLabel(new Date(2026, 11, 20, 9, 0).toISOString(), now)).toMatch(/^내일 /);
    expect(whenLabel(new Date(2026, 11, 22, 9, 0).toISOString(), now)).toMatch(/^12월 22일 \(화\) /);
  });
});
