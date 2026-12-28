import { describe, expect, it } from "vitest";
import type { RunStatus, WorkflowNode, WorkflowRun } from "../types";
import { asksToCheck, autoPickOf, freshEnds, runNotice } from "./runAlerts";

const run = (id: number, status: RunStatus) => ({ id, status, title: "📰 소식" }) as WorkflowRun;
const node = (over: Partial<WorkflowNode>) => ({ id: "a", employee_id: 1, prompt: "", confirm: true, x: 0, y: 0, ...over });
const POST = "## 제목\n월세\n## 본문\n글\n## 태그\n월세\n## 올리기 전에 볼 것\n";

describe("run alerts", () => {
  it("tells about a run once, and not about how things were when the page opened", () => {
    const seen = new Map<number, RunStatus>();
    const ids = (...list: WorkflowRun[]) => freshEnds(seen, list).map((r) => r.id);
    expect(ids(run(1, "done"), run(2, "waiting"), run(3, "running"))).toEqual([]);
    expect(ids(run(1, "done"), run(2, "running"), run(3, "running"))).toEqual([]);
    expect(ids(run(1, "done"), run(2, "done"), run(3, "waiting"))).toEqual([2, 3]);
    expect(ids(run(2, "done"), run(3, "waiting"))).toEqual([]);
    expect(ids(run(3, "failed"))).toEqual([3]);
    expect(ids(run(3, "running"), run(4, "running"))).toEqual([]);
    expect(ids(run(3, "cancelled"), run(4, "failed"))).toEqual([4]); // ■ was the owner's own
  });

  it("knows a post that asks for a look first", () => {
    expect(asksToCheck(`${POST}확인하고 올려요: 금액`)).toBe(true);
    expect(asksToCheck(`${POST}\n- **확인하고 올려요: 금액**`)).toBe(true);
    expect(asksToCheck(`${POST}바로 올려도 돼요\n확인하고 올려요`)).toBe(false);
    expect(asksToCheck("확인하고 올려요")).toBe(false);
    expect(asksToCheck(POST)).toBe(false);
  });

  it("uses our own words, never the result's", () => {
    expect(runNotice(run(1, "done"), `${POST}바로 올려도 돼요`)).toEqual({ title: "📝 글이 다 됐어요", body: "📋 📰 소식" });
    expect(runNotice(run(1, "done"), `${POST}확인하고 올려요: 비밀`).title).toBe("👀 글이 다 됐어요. 확인하고 올려 주세요");
    expect(runNotice(run(1, "done"), "보고서").title).toBe("🎁 결과물이 다 됐어요");
    expect(runNotice(run(1, "done"), null).title).toBe("🎁 결과물이 다 됐어요");
    expect(runNotice(run(1, "failed"), null).title).toBe("😵 레시피가 멈췄어요");
    expect(runNotice(run(1, "waiting"), null).title).toBe("🙋 레시피가 사장님을 기다려요");
  });

  it("reads how the recipe picks", () => {
    expect(autoPickOf([node({})])).toBeNull();
    expect(autoPickOf([node({ choose: true }), node({ id: "b" })])).toBe(false);
    expect(autoPickOf([node({ choose: true, auto_pick: true })])).toBe(true);
    expect(autoPickOf([node({ choose: true, auto_pick: true }), node({ id: "b", choose: true })])).toBe(false); // it still stops once
  });
});
