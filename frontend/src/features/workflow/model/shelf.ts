/** 🎁 결과물 보관함 (docs/specs/2026-12-25-result-shelf.md). */

import type { ResultItem, ResultPage, WorkflowRun } from "../types";
import { whenLabel } from "./schedule";

/** The longest search the server takes. */
export const MAX_QUERY = 100;

/** `more` added to the list: newest first, one line per run (the later answer wins). */
export function addResults(list: ResultItem[], more: ResultItem[]): ResultItem[] {
  const byRun = new Map([...list, ...more].map((i) => [i.run_id, i]));
  return [...byRun.values()].sort((a, b) => b.run_id - a.run_id);
}

/** The first page asked for again. When it no longer reaches the lines shown, there is a gap between: start over. */
export function firstAgain(shown: ResultPage, page: ResultPage): ResultPage {
  const oldest = page.items.at(-1)?.run_id ?? 0;
  if (shown.items.length === 0 || (page.next !== null && oldest > shown.items[0].run_id)) return page;
  return { items: addResults(shown.items, page.items), next: shown.next };
}

/** What a live run message means for the shelf: a new rating for a line, a finished run to ask for ("reload"), or nothing. */
export function shelfAfter(list: ResultItem[], run: WorkflowRun): ResultItem[] | "reload" | null {
  const had = list.find((i) => i.run_id === run.id);
  if (!had) return run.status === "done" ? "reload" : null;
  const rating = run.rating ?? null;
  return had.rating === rating ? null : list.map((i) => (i === had ? { ...i, rating } : i));
}

/** "오늘 오후 4:18", "12월 24일 (목) …", and with its year when that is not this one. */
export function madeLabel(iso: string, now = new Date()): string {
  const year = new Date(iso).getFullYear();
  return year === now.getFullYear() ? whenLabel(iso, now) : `${year}년 ${whenLabel(iso, now)}`;
}
