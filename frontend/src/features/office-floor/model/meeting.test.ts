import { describe, expect, it } from "vitest";
import type { Issue } from "@/features/issues";
import { handoffOrder, meetingSeats, noteSnapshot, speechBubble, startsHandoff } from "./meeting";

function issue(id: number, over: Partial<Issue> = {}): Issue {
  return {
    id, office_id: 1, title: "t", body: "", priority: "normal", status: "meeting", lead_id: 1, rounds: 1, meetings: 1,
    attendees: [], plan: null, report: null, notes: [], failure: null, created_at: null, updated_at: null, ...over,
  };
}

describe("meeting room", () => {
  it("seats the lead first, then the invited, for the oldest meeting only", () => {
    expect([...meetingSeats([issue(2, { lead_id: 9, attendees: [8] }), issue(1, { attendees: [3, 4] })])]).toEqual([
      [1, 0],
      [3, 1],
      [4, 2],
    ]);
  });

  it("is empty without a meeting and keeps to five seats", () => {
    expect(meetingSeats([issue(1, { status: "planned" })]).size).toBe(0);
    expect(meetingSeats([issue(1, { attendees: [2, 3, 4, 5, 6, 7, 1] })]).size).toBe(5);
  });

  it("hands work to each assignee once, never to the lead", () => {
    const plan = {
      key: "k",
      summary: "",
      tasks: [
        { assignee_id: 3, prompt: "a", after: [] },
        { assignee_id: 1, prompt: "b", after: [] },
        { assignee_id: 2, prompt: "c", after: [] },
        { assignee_id: 3, prompt: "d", after: [] },
      ],
    };
    expect(handoffOrder(issue(1, { status: "in_progress", plan }))).toEqual([3, 2]);
  });

  it("shows the start of what was said on one line", () => {
    expect(speechBubble("  안녕\n  하세요 ")).toBe("🗣️ 안녕 하세요");
    expect(speechBubble("가".repeat(80))).toBe(`🗣️ ${"가".repeat(59)}…`);
  });
});

describe("handoff walk", () => {
  it("starts only on planned → in_progress seen live, once", () => {
    const seen = new Map<number, Issue["status"]>();
    noteSnapshot(seen, [issue(1, { status: "planned" })]);
    expect(startsHandoff(seen, issue(1, { status: "in_progress" }))).toBe(true);
    expect(startsHandoff(seen, issue(1, { status: "in_progress" }))).toBe(false);
  });

  it("does not fire late for an approval missed while offline", () => {
    const seen = new Map<number, Issue["status"]>();
    noteSnapshot(seen, [issue(1, { status: "planned" })]);
    noteSnapshot(seen, [issue(1, { status: "in_progress" })]); // the re-synced board after reconnecting
    expect(startsHandoff(seen, issue(1, { status: "in_progress" }))).toBe(false);
  });

  it("needs a lead and a known previous status", () => {
    const seen = new Map<number, Issue["status"]>([[1, "planned"]]);
    expect(startsHandoff(seen, issue(1, { status: "in_progress", lead_id: null }))).toBe(false);
    expect(startsHandoff(new Map(), issue(2, { status: "in_progress" }))).toBe(false);
  });
});
