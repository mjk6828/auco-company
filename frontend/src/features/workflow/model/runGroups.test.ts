import { describe, expect, it } from "vitest";
import type { NodeState, WorkflowRun } from "../types";
import { againFrom, groupRuns as group, isWorking, researchLabel, runName } from "./runGroups";

const groupRuns = (runs: WorkflowRun[], recipes = [5, 6, 7]) => group(runs, new Set(recipes));
const now = new Date(2026, 11, 26, 18, 0);
const at = (h: number) => new Date(2026, 11, 26, h, 0).toISOString();

function run(id: number, more: Partial<WorkflowRun> & { choose?: boolean; a?: NodeState } = {}): WorkflowRun {
  const { choose = true, a = "done", ...rest } = more;
  const node = (n: string, c: boolean) => ({ id: n, employee_id: 1, prompt: n, confirm: c, choose: c, x: 0, y: 0 });
  return {
    id, office_id: 1, workflow_id: 6, title: "소식", nodes: [node("a", choose), node("b", false)],
    edges: [{ source: "a", target: "b" }], inputs: {}, states: { a, b: "done" }, status: "done", failure: null,
    schedule_id: null, version: 1, created_at: at(id), updated_at: at(id), ...rest,
  } as WorkflowRun;
}
const pick = (name: string) => ({ picks: { a: { name, own: false } } });

describe("groupRuns", () => {
  it("puts runs of one research together, the newest group first", () => {
    const g = groupRuns([
      run(8, { workflow_id: 7, again_of: 7 }), run(7, { workflow_id: 7 }), run(6, { again_of: 4 }), run(5, { again_of: 4 }),
      run(4), run(3, { workflow_id: 5, choose: false }), run(2),
    ]);
    expect(g.map((x) => [x.key, x.research.map((s) => [s.id, s.runs.map((r) => r.id)])])).toEqual([
      ["w:7", [[7, [8, 7]]]],
      ["w:6", [[4, [6, 5, 4]], [2, [2]]]],
      ["w:5", [[3, [3]]]],
    ]);
    expect(g.map((x) => x.research[0].picks)).toEqual([true, true, false]);
  });
  it("keeps a research whose first run is no longer in the list", () => {
    const [g] = groupRuns([run(30, { again_of: 4, ...pick("가") })]);
    expect(researchLabel(g.research[0], true, now)).toBe("🔎 조사 #4 · 글 1편");
  });
  it("tells deleted recipes apart by name", () => {
    expect(groupRuns([run(3, { workflow_id: null }), run(2, { workflow_id: null, title: "다른" })])).toHaveLength(2);
  });
  it("keeps a just deleted recipe's runs together, whether or not they were read again", () => {
    const g = groupRuns([run(5, { workflow_id: null, again_of: 4 }), run(4)], []);
    expect(g.map((x) => x.research.map((r) => r.runs.length))).toEqual([[2]]);
  });
  it("is busy while something works or waits", () => {
    const busy = (status: WorkflowRun["status"]) => groupRuns([run(5, { status }), run(4)])[0].busy;
    expect([busy("running"), busy("waiting"), busy("failed"), busy("done"), busy("cancelled")]).toEqual([true, true, true, false, false]);
  });
});

describe("names", () => {
  const name = (r: WorkflowRun, blog = true) => runName(r, groupRuns([r])[0].research[0], blog, now);
  it("is what was picked, or how far it is", () => {
    expect(name(run(4, pick("버팀목")))).toBe("버팀목");
    expect(name(run(4, { status: "running", a: "running" }))).toBe("조사하는 중");
    expect(name(run(4, { status: "waiting", a: "waiting" }))).toBe("글감 고를 차례");
    expect(name(run(4, { status: "waiting", a: "waiting" }), false)).toBe("후보 고를 차례");
    expect(name(run(4, { status: "cancelled", a: "waiting" }))).toBe("글감 고르지 않음");
  });
  it("does not say 고르지 않음 when the pick never came", () => {
    expect(name(run(4, { status: "failed", a: "failed" }))).toBe("조사하다 멈춤");
    expect(name(run(4, { status: "failed", a: "pending" }))).toBe("조사하다 멈춤");
    expect(name(run(4, { status: "cancelled", a: "skipped" }))).toBe("조사하다 그만둠");
    expect(name(run(4, { status: "waiting", a: "pending" }))).toBe("조사 중 확인 기다림");
    expect(name(run(4, { a: "passed" }))).toBe("오늘 오전 4:00");
    expect(name(run(4, { status: "running", a: "passed" }))).toBe("오늘 오전 4:00");
  });
  it("is the time for a recipe without a pick", () => expect(name(run(4, { choose: false }))).toBe("오늘 오전 4:00"));
  it("counts only what was picked", () => {
    const [g] = groupRuns([run(6, { again_of: 4, ...pick("가") }), run(4, pick("나"))]);
    expect(researchLabel(g.research[0], true, now)).toBe("🔎 오늘 오전 4:00 조사 · 글 2편");
    expect(researchLabel(g.research[0], false, now)).toContain("2개");
    expect(researchLabel(groupRuns([run(4)])[0].research[0], true, now)).toBe("🔎 오늘 오전 4:00 조사");
  });
});

describe("againFrom", () => {
  const from = (...rs: WorkflowRun[]) => againFrom(groupRuns(rs)[0].research[0])?.id ?? null;
  it("is the newest run that is over and got past its 🙋 step", () => {
    expect(from(run(6, { again_of: 4, status: "running" }), run(5, { again_of: 4 }), run(4))).toBe(5);
    expect(from(run(4, { status: "failed" }))).toBe(4);
    expect(from(run(4, { status: "failed", a: "failed" }))).toBeNull();
    expect(from(run(4, { status: "waiting", a: "waiting" }))).toBeNull();
    expect(from(run(4, { choose: false }))).toBeNull();
    expect(from(run(4, { edges: [] }))).toBeNull();
    expect(from(run(4, { edges: [{ source: "a", target: "b", again: true }] }))).toBeNull();
  });
});

describe("isWorking", () => {
  const working = (more: Parameters<typeof run>[1]) => isWorking(groupRuns([run(5, more), run(4)])[0]);
  it("lets only a run that waits for a pick be", () => {
    expect(working({ status: "running" })).toBe(true);
    expect(working({ status: "waiting", states: { a: "done", b: "waiting" } })).toBe(true); // ✋
    expect(working({ status: "waiting", states: { a: "done", b: "pick" } })).toBe(true); // 🔀
    expect(working({ status: "waiting", a: "waiting" })).toBe(false);
    expect(working({ status: "failed" })).toBe(false);
    expect(working({})).toBe(false);
  });
});
