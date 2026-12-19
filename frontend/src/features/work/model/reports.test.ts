import { describe, expect, it } from "vitest";
import type { Task } from "../types";
import { REPORT_LIMIT, applyReport, isReport, reportTime } from "./reports";

const task = (id: number, over: Partial<Task> = {}): Task => ({
  id,
  office_id: 1,
  employee_id: 1,
  prompt: "일",
  kind: "order",
  status: "done",
  result: "끝",
  cost_usd: null,
  created_at: "2026-12-19T01:00:00Z",
  started_at: null,
  finished_at: null,
  relay_id: null,
  relay_step: null,
  ...over,
});

describe("isReport", () => {
  it("takes done and failed work, not talk, unfinished or cancelled work", () => {
    expect(isReport(task(1))).toBe(true);
    expect(isReport(task(1, { status: "failed", kind: "report" }))).toBe(true);
    expect(isReport(task(1, { kind: "meeting_opinion" }))).toBe(false);
    expect(isReport(task(1, { status: "running" }))).toBe(false);
    expect(isReport(task(1, { status: "cancelled" }))).toBe(false);
  });
});

describe("applyReport", () => {
  it("puts a newly finished task in, newest first, once", () => {
    const list = [task(5), task(2)];
    expect(applyReport(list, task(7), 1).map((t) => t.id)).toEqual([7, 5, 2]);
    expect(applyReport(list, task(3), 1).map((t) => t.id)).toEqual([5, 3, 2]);
    const again = applyReport(list, task(5, { result: "새 글" }), 1);
    expect(again.map((t) => [t.id, t.result])).toEqual([[5, "새 글"], [2, "끝"]]);
  });

  it("leaves the list alone for other offices and for work that is not a report", () => {
    const list = [task(5)];
    expect(applyReport(list, task(7, { office_id: 2 }), 1)).toBe(list);
    expect(applyReport(list, task(7, { status: "running" }), 1)).toBe(list);
    expect(applyReport(list, task(7, { kind: "meeting_close" }), 1)).toBe(list);
  });

  it("keeps at most the page size", () => {
    const full = Array.from({ length: REPORT_LIMIT }, (_, i) => task(REPORT_LIMIT - i));
    const next = applyReport(full, task(100), 1);
    expect(next).toHaveLength(REPORT_LIMIT);
    expect(next[0].id).toBe(100);
  });
});

describe("reportTime", () => {
  it("shows only the time today and the date on other days", () => {
    const now = new Date("2026-12-19T12:00:00");
    const today = reportTime(new Date("2026-12-19T09:30:00").toISOString(), now);
    expect(today).not.toMatch(/월/);
    expect(reportTime(new Date("2026-12-18T09:30:00").toISOString(), now)).toMatch(/^12월 18일 /);
  });
});
