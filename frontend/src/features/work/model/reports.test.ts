import { describe, expect, it } from "vitest";
import type { Task } from "../types";
import { REPORT_LIMIT, applyReport, isReport, ownerTodos, reportSource, reportTime, reportTitle } from "./reports";

const task = (id: number, over: Partial<Task> = {}): Task => ({
  id,
  office_id: 1,
  employee_id: 1,
  prompt: "일",
  kind: "report",
  status: "done",
  result: "끝",
  cost_usd: null,
  created_at: "2026-12-19T01:00:00Z",
  started_at: null,
  finished_at: null,
  run_id: null,
  node_id: null,
  issue_id: 9,
  ...over,
});

describe("isReport", () => {
  it("takes the lead's final reports that ended, nothing else", () => {
    expect(isReport(task(1))).toBe(true);
    expect(isReport(task(1, { status: "failed" }))).toBe(true);
    expect(isReport(task(1, { kind: "order" }))).toBe(false);
    expect(isReport(task(1, { kind: "workflow" }))).toBe(false);
    expect(isReport(task(1, { kind: "meeting_opinion" }))).toBe(false);
    expect(isReport(task(1, { kind: "division_report", issue_id: null, division_issue_id: 3 }))).toBe(true); // 🏢
    expect(isReport(task(1, { kind: "division_close" }))).toBe(false);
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
    expect(applyReport(list, task(7, { kind: "workflow" }), 1)).toBe(list);
  });

  it("keeps at most the page size", () => {
    const full = Array.from({ length: REPORT_LIMIT }, (_, i) => task(REPORT_LIMIT - i));
    const next = applyReport(full, task(100), 1);
    expect(next).toHaveLength(REPORT_LIMIT);
    expect(next[0].id).toBe(100);
  });
});

describe("report title, source and to-dos", () => {
  const report = [
    "",
    "  [일부 완료] 비밀번호 찾기 — 화면은 됐고 메일은 남음  ",
    "결론.",
    "■ 사용자가 할 일",
    "1. backend/.env 에 SMTP 값 넣기",
    "   2) 다시 맡기기",
    "- 메모(번호 아님)",
    "■ 참고",
    "3. 이건 세지 않음",
  ].join("\n");

  it("takes the first line as the title, none for a failed run or an empty report", () => {
    expect(reportTitle(task(1, { result: report }))).toBe("[일부 완료] 비밀번호 찾기 — 화면은 됐고 메일은 남음");
    expect(reportTitle(task(1, { result: "x".repeat(200) }), 10)).toBe("xxxxxxxxx…");
    expect(reportTitle(task(1, { status: "failed", result: "오류" }))).toBeNull();
    expect(reportTitle(task(1, { result: " \n " }))).toBeNull();
  });

  it("counts only the numbered items of the owner's section", () => {
    expect(ownerTodos(report)).toBe(2);
    expect(ownerTodos("■ 사용자가 할 일\n없음\n■ 참고")).toBe(0);
    expect(ownerTodos(null)).toBe(0);
  });

  it("names where the report comes from", () => {
    expect(reportSource(task(1))).toBe("📋 이슈");
    expect(reportSource(task(1, { issue_id: null, run_id: 3 }))).toBe("🧩 워크플로우");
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

describe("reportSource for 🏢", () => {
  it("names a division report", () => {
    expect(reportSource(task(1, { kind: "division_report", issue_id: null, division_issue_id: 3 }))).toBe("🏢 본부");
  });
});
