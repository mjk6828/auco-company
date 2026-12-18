import { describe, expect, it } from "vitest";
import type { Issue, MeetingNote, Plan } from "../types";
import {
  actionsFor,
  applyIssue,
  applyNote,
  byColumn,
  meetingCalls,
  meetingsOf,
  mergeSnapshot,
  needsOwner,
  planCalls,
  planProblem,
  removeItem,
  toggleAfter,
  withHeard,
} from "./board";

function issue(id: number, over: Partial<Issue> = {}): Issue {
  return {
    id, office_id: 1, title: `이슈 ${id}`, body: "", priority: "normal", status: "open", lead_id: null, rounds: 1,
    meetings: 0, attendees: [], plan: null, report: null, notes: [], failure: null, created_at: null,
    updated_at: null, ...over,
  };
}

function note(id: number, meeting = 1): MeetingNote {
  return { id, issue_id: 1, meeting, speaker_id: 2, kind: "opinion", round: 1, text: `말 ${id}`, created_at: null };
}

const plan: Plan = {
  key: "k",
  summary: "s",
  tasks: [
    { assignee_id: 2, prompt: "a", after: [] },
    { assignee_id: 3, prompt: "b", after: [0] },
    { assignee_id: 2, prompt: "c", after: [0, 1] },
  ],
};

describe("board", () => {
  it("puts what waits for the owner first and sorts by priority, then newest", () => {
    const cols = byColumn([
      issue(1, { status: "planned" }),
      issue(2, { status: "review", priority: "high" }),
      issue(3, { status: "failed" }),
      issue(4),
      issue(5, { status: "reporting" }),
      issue(6, { status: "closed" }),
    ]);
    expect(cols[0].issues.map((i) => i.id)).toEqual([2, 3, 1]);
    expect(cols.find((c) => c.key === "working")!.issues.map((i) => i.id)).toEqual([5]);
    expect(cols.flatMap((c) => c.issues)).toHaveLength(6);
  });

  it("knows what needs the owner", () => {
    expect(["planned", "review", "failed"].every((s) => needsOwner(issue(1, { status: s as Issue["status"] })))).toBe(true);
    expect(needsOwner(issue(1, { status: "meeting" }))).toBe(false);
  });

  it("applies live updates and keeps them over an older snapshot", () => {
    const list = applyIssue([issue(1), issue(2)], issue(1, { status: "meeting" }));
    expect(list.map((i) => [i.id, i.status])).toEqual([[2, "open"], [1, "meeting"]]);
    const merged = mergeSnapshot([issue(1), issue(2)], [issue(1, { status: "closed" }), issue(3)]);
    expect(merged.map((i) => [i.id, i.status])).toEqual([[3, "open"], [2, "open"], [1, "closed"]]);
  });

  it("adds a meeting note once, in order, and groups by meeting", () => {
    let m = applyNote([note(1)], note(3));
    m = applyNote(m, note(2, 2));
    m = applyNote(m, note(3));
    expect(m.map((n) => n.id)).toEqual([1, 2, 3]);
    expect(meetingsOf(m).map((g) => [g.meeting, g.notes.map((n) => n.id)])).toEqual([[2, [2]], [1, [1, 3]]]);
  });

  it("keeps notes heard while the minutes were loading", () => {
    // the fetch answered with notes 1-2; note 3 arrived live before the answer, note 2 was heard and fetched
    expect(withHeard([note(1), note(2)], [note(3), note(2)]).map((n) => n.id)).toEqual([1, 2, 3]);
    expect(withHeard([note(1)], []).map((n) => n.id)).toEqual([1]);
  });

  it("offers the right buttons", () => {
    expect(actionsFor("open")).toMatchObject({ start: true, edit: true, approve: false, close: true });
    expect(actionsFor("planned")).toMatchObject({ start: false, approve: true, editPlan: true, rethink: true });
    expect(actionsFor("review")).toMatchObject({ finish: true, rethink: true });
    expect(actionsFor("failed")).toMatchObject({ start: true, rethink: true, close: true });
    expect(actionsFor("done").close).toBe(false);
    expect(Object.values(actionsFor("in_progress")).filter(Boolean)).toEqual([true]); // only close
  });

  it("counts claude runs", () => {
    expect(meetingCalls(3, 1)).toBe(5);
    expect(meetingCalls(9, 2)).toBe(10); // at most 4 attendees
    expect(meetingCalls(0, 1)).toBe(2);
    expect(planCalls(plan)).toBe(4);
  });
});

describe("plan editing", () => {
  it("removing an item renumbers what came after it", () => {
    expect(removeItem(plan, 0).tasks.map((t) => t.after)).toEqual([[], [0]]);
    expect(removeItem(plan, 1).tasks.map((t) => t.after)).toEqual([[], [0]]);
  });

  it("toggles order only towards earlier items", () => {
    expect(toggleAfter(plan, 2, 1).tasks[2].after).toEqual([0]);
    expect(toggleAfter(plan, 1, 0).tasks[1].after).toEqual([]);
    expect(toggleAfter(plan, 0, 0)).toBe(plan);
    expect(toggleAfter(plan, 1, 2)).toBe(plan);
  });

  it("checks like the backend", () => {
    expect(planProblem(plan, [2, 3])).toBeNull();
    expect(planProblem({ ...plan, tasks: [] }, [2])).toContain("1~8");
    expect(planProblem(plan, [2])).toContain("2번 업무의 담당자");
    expect(planProblem({ ...plan, tasks: [{ assignee_id: 2, prompt: " ", after: [] }] }, [2])).toContain("내용");
    expect(planProblem({ ...plan, tasks: [{ assignee_id: 2, prompt: "x".repeat(2001), after: [] }] }, [2])).toContain("2000");
    expect(planProblem({ ...plan, tasks: [{ assignee_id: 2, prompt: "x", after: [0] }] }, [2])).toContain("앞선");
  });
});
