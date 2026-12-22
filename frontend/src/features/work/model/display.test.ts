import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../types";
import { EVENT_ICON, TASK_STATUS, bubbleFromEvent, clockTime, costLabel } from "./display";

const ev = (kind: TaskEvent["kind"], summary = "요약"): TaskEvent => ({ id: 1, task_id: 1, kind, summary, created_at: "" });

describe("bubbleFromEvent", () => {
  it("marks results as done and errors as error", () => {
    expect(bubbleFromEvent(ev("result")).tone).toBe("done");
    expect(bubbleFromEvent(ev("error")).tone).toBe("error");
  });
  it.each(["text", "tool", "tool_result", "system"] as const)("treats %s as work in progress", (kind) => {
    expect(bubbleFromEvent(ev(kind)).tone).toBe("work");
  });
  it("prefixes the kind's icon and keeps agent text as plain text", () => {
    const b = bubbleFromEvent(ev("text", "<b>안녕</b>"));
    expect(b.text).toBe(`${EVENT_ICON.text} <b>안녕</b>`);
  });
});

describe("display tables", () => {
  it("has a label for every task status and an icon for every event kind", () => {
    for (const s of ["queued", "running", "done", "failed", "cancelled"] as const) expect(TASK_STATUS[s].label).toBeTruthy();
    for (const k of ["text", "tool", "tool_result", "result", "error", "system"] as const) expect(EVENT_ICON[k]).toBeTruthy();
  });
});

describe("clockTime", () => {
  it("reads server times as UTC with or without the Z suffix (tests run in Asia/Seoul, UTC+9)", () => {
    expect(clockTime("2026-12-18T03:04:00")).toBe("오후 12:04");
    expect(clockTime("2026-12-18T03:04:00Z")).toBe("오후 12:04");
  });
});

describe("costLabel", () => {
  it("says an estimate like the usage window", () => {
    expect(costLabel(null)).toBe("");
    expect(costLabel(Number.NaN)).toBe("");
    expect(costLabel(0)).toBe("💰 $0");
    expect(costLabel(0.0004)).toBe("💰 약 $0.001 미만");
    expect(costLabel(0.0123)).toBe("💰 약 $0.01");
    expect(costLabel(0.004)).toBe("💰 약 $0.004");
  });
});
