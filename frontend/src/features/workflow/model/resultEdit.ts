import type { RunDetail } from "../types";
import { charCount } from "./exportResult";

/** ✏️ 글 고치기 (docs/specs/2026-12-26-naver-draft.md): the backend's limit (work/domain/result_edit.py). */
export const MAX_EDIT = 30_000;

/** Why this text can't be saved (null: it can). `shown`: what the card shows now. */
export function editProblem(text: string, shown: string): string | null {
  if (!text.trim()) return "글이 비어 있어요.";
  const n = charCount(text);
  if (n > MAX_EDIT) return `${MAX_EDIT.toLocaleString()}자까지 저장할 수 있어요(지금 ${n.toLocaleString()}자).`;
  return text === shown ? "바뀐 곳이 없어요." : null;
}

/** What the card shows and copies: the owner's version if there is one. A textarea turns every line end into \n, so
 * the original does too: opening it is no change. */
export function shownText(original: string | null, edited: RunDetail["edited"]): string | null {
  return original === null ? null : (edited?.text ?? original).replace(/\r\n?/g, "\n");
}

/** ✏️ words not saved yet. They stay in this tab (sessionStorage) while the owner looks around the app: every way out
 * (the list, the office, 뒤로) keeps them, and the card opens the editor with them again. */
export interface UnsavedEdit {
  words: string;
  /** The text it was opened with. */
  from: string;
  /** The `edited_at` it was opened over (null: the original). */
  base: string | null;
}

type Shelf = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** With the start time: a closed office's run numbers are used again. */
const keyOf = (run: { id: number; created_at: string }) => `auco:edit:${run.id}:${run.created_at}`;

export function readUnsaved(run: { id: number; created_at: string }, shelf: Shelf): UnsavedEdit | null {
  try {
    const v = JSON.parse(shelf.getItem(keyOf(run)) ?? "null");
    const ok = v && typeof v.words === "string" && typeof v.from === "string" && (v.base === null || typeof v.base === "string");
    return ok ? { words: v.words, from: v.from, base: v.base } : null;
  } catch {
    return null; // storage is off, or something else wrote there
  }
}

/** null: nothing to keep any more (saved, thrown away or back to how it was). */
export function keepUnsaved(run: { id: number; created_at: string }, edit: UnsavedEdit | null, shelf: Shelf): void {
  try {
    if (edit) shelf.setItem(keyOf(run), JSON.stringify(edit));
    else shelf.removeItem(keyOf(run));
  } catch {
    // storage is off or full: the words are still in the editor, and closing the window still asks
  }
}
