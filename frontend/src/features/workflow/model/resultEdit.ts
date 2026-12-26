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
