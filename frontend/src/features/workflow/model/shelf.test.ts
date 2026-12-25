import { describe, expect, it } from "vitest";
import type { ResultItem, WorkflowRun } from "../types";
import { addResults, firstAgain, madeLabel, shelfAfter } from "./shelf";

const item = (run_id: number, over: Partial<ResultItem> = {}): ResultItem => ({
  run_id,
  title: `글 ${run_id}`,
  recipe: "블로그",
  workflow_id: 1,
  scheduled: false,
  rating: null,
  created_at: "2026-12-25T07:18:00Z",
  ...over,
});
const run = (id: number, over: Partial<WorkflowRun>) => ({ id, status: "done", rating: null, ...over }) as WorkflowRun;

describe("🎁 결과물 보관함", () => {
  it("이어 받은 것을 새것부터 한 번씩만 둔다", () => {
    const list = addResults([item(5), item(3)], [item(6), item(3, { title: "고친 글" }), item(1)]);
    expect(list.map((i) => i.run_id)).toEqual([6, 5, 3, 1]);
    expect(list[2].title).toBe("고친 글");
  });

  it("첫 쪽을 다시 받으면 보던 것에 잇고, 사이가 비면 처음부터 보여 준다", () => {
    const shown = { items: [item(5), item(3)], next: 3 };
    expect(firstAgain(shown, { items: [item(6), item(5)], next: 5 })).toEqual({ items: [item(6), item(5), item(3)], next: 3 });
    const far = { items: [item(9), item(8)], next: 8 };
    expect(firstAgain(shown, far)).toBe(far);
    expect(firstAgain({ items: [], next: null }, far)).toBe(far);
  });

  it("평가는 그 줄만 바꾸고, 새로 끝난 실행은 다시 불러온다", () => {
    const list = [item(5), item(3)];
    expect(shelfAfter(list, run(3, { rating: "used" }))).toEqual([item(5), item(3, { rating: "used" })]);
    expect(shelfAfter(list, run(3, {}))).toBeNull();
    expect(shelfAfter(list, run(7, {}))).toBe("reload");
    expect(shelfAfter(list, run(7, { status: "running" }))).toBeNull();
  });

  it("올해가 아니면 연도를 붙인다", () => {
    const now = new Date(2027, 0, 2, 9);
    expect(madeLabel(new Date(2027, 0, 2, 8).toISOString(), now)).toMatch(/^오늘/);
    expect(madeLabel(new Date(2026, 11, 25, 8).toISOString(), now)).toMatch(/^2026년 12월 25일/);
  });
});
