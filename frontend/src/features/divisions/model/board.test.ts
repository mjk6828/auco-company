import { describe, expect, it } from "vitest";
import type { DivisionIssue, DivisionNote, Part, PartDraft } from "../types";
import { afterLabel, applyNote, draftProblem, meetingCalls, needsOwner, removePart, toggleAfter } from "./board";

const p = (office_id: number, after: number[] = []): PartDraft => ({ office_id, title: `${office_id}`, body: "", after });

function issue(status: DivisionIssue["status"], parts: Partial<Part>[] = []): DivisionIssue {
  return {
    id: 1,
    division_id: 1,
    title: "t",
    body: "",
    priority: "normal",
    office_ids: [],
    status,
    head_id: null,
    head_office_id: null,
    split_summary: null,
    split_key: null,
    parts: parts.map((x, i) => ({ index: i, office_id: i, team: "", title: "", body: "", after: [], state: "started", issue_id: 1, issue_status: "meeting", ...x })),
    report: null,
    notes: [],
    failure: null,
    failed_in: null,
    created_at: null,
    updated_at: null,
  };
}

describe("🏢 division board", () => {
  it("counts the meeting's claude calls", () => {
    expect(meetingCalls(3, true)).toBe(4);
    expect(meetingCalls(3, false)).toBe(5);
  });

  it("keeps the order right when a part goes", () => {
    expect(removePart([p(1), p(2, [0]), p(3, [0, 1])], 0)).toEqual([p(2), p(3, [0])]);
    expect(toggleAfter([p(1), p(2)], 1, 0)[1].after).toEqual([0]);
    expect(toggleAfter([p(1), p(2, [0])], 1, 0)[1].after).toEqual([]);
    expect(toggleAfter([p(1), p(2)], 0, 1)).toEqual([p(1), p(2)]); // only earlier parts
    expect(afterLabel([0, 2])).toBe("1번, 3번 몫 ✅ 뒤");
  });

  it("says what blocks saving a split", () => {
    expect(draftProblem([])).toContain("하나는");
    expect(draftProblem([p(1), p(1)])).toContain("하나만");
    expect(draftProblem([{ ...p(1), title: " " }])).toContain("제목");
    expect(draftProblem([p(1), p(2)])).toBeNull();
  });

  it("knows when the owner is needed", () => {
    expect(needsOwner(issue("split_ready"))).toBe(true);
    expect(needsOwner(issue("running", [{ state: "waiting" }]))).toBe(false);
    expect(needsOwner(issue("running", [{ state: "blocked", issue_id: null, issue_status: null }]))).toBe(true);
    expect(needsOwner(issue("running", [{ issue_status: "review" }]))).toBe(true); // ✅ it so the next team starts
    expect(needsOwner(issue("running", [{ issue_status: "failed" }]))).toBe(true);
    expect(needsOwner(issue("running", [{ issue_status: "planned" }]))).toBe(true); // the team's plan waits
  });

  it("adds live notes once, in order", () => {
    const n = (id: number) => ({ id }) as DivisionNote;
    expect(applyNote([n(1), n(3)], n(2)).map((x) => x.id)).toEqual([1, 2, 3]);
    expect(applyNote([n(1)], n(1))).toHaveLength(1);
  });
});
