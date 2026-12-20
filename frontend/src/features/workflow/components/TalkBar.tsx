"use client";

import { useState } from "react";
import { MAX_ASK, askProblem } from "../model/aiDraft";

/** 💬 말로 고치기: one line about what to change in the recipe on screen, ■ 멈추기 while it works, then what the AI
 * says it changed (agent output: text only) and ↩ 고치기 전으로. */
export function TalkBar({
  busy,
  error,
  blocked,
  onAsk,
  onStop,
  changes,
  advice,
  undoable,
  onUndo,
}: {
  busy: boolean;
  error: string | null;
  /** Why asking can't start now (null: it can). */
  blocked: string | null;
  /** True when the answer came and is now in the editor (the line is then cleared). */
  onAsk: (words: string) => Promise<boolean>;
  onStop: () => void;
  /** The last answer's "바꾼 점" lines. */
  changes: string[];
  advice: string;
  /** How many 💬 changes ↩ can take back, one per press. */
  undoable: number;
  onUndo: () => void;
}) {
  const [words, setWords] = useState("");
  const why = blocked ?? askProblem(words);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || why) return;
    if (await onAsk(words)) setWords("");
  }

  return (
    <div className="flex flex-col gap-2 rounded-2xl border-2 border-[#c9b8ff] bg-[#f6f2ff] px-3 py-2">
      <form className="flex flex-wrap items-center gap-2" onSubmit={submit}>
        <label className="flex min-w-[240px] flex-1 items-center gap-2">
          <span className="shrink-0 font-display text-sm">💬 어떻게 고칠까요?</span>
          <input
            className="input min-w-0 flex-1 !py-1 text-sm"
            maxLength={MAX_ASK}
            disabled={busy}
            placeholder="검토 단계를 하나 넣어 줘 / 글을 더 짧게 쓰라고 해 줘"
            value={words}
            onChange={(e) => setWords(e.target.value)}
          />
        </label>
        {busy ? (
          <>
            <span className="text-sm text-ink-soft" role="status">
              💬 고치는 중…
            </span>
            <button type="button" className="btn btn-ghost !py-1 text-sm" onClick={onStop}>
              ■ 멈추기
            </button>
          </>
        ) : (
          <button
            type="submit"
            className="btn btn-primary !py-1 text-sm"
            disabled={why !== null}
            title={why ?? "지금 편집기에 있는 그대로를 고쳐요. 💾 저장해야 반영돼요."}
          >
            💬 고쳐 주세요
          </button>
        )}
        {undoable > 0 && !busy && (
          <button
            type="button"
            className="btn btn-ghost !py-1 text-sm"
            title="이번 고치기 바로 전으로 돌아가요 (그 뒤에 손으로 고친 것도 함께 돌아가요)"
            onClick={onUndo}
          >
            ↩ 고치기 전으로{undoable > 1 && ` (${undoable})`}
          </button>
        )}
      </form>
      {blocked && !busy && <p className="text-xs text-ink-soft">{blocked}</p>}
      {error && (
        <p className="text-sm text-[#d14b4b]" role="alert">
          {error}
        </p>
      )}
      {(changes.length > 0 || advice) && (
        <div className="rounded-xl bg-white/70 px-3 py-2 text-sm" role="note">
          {changes.length > 0 && (
            <>
              <p className="font-display text-xs text-ink-soft">💬 이렇게 고쳤어요 — 읽어 보고 💾 저장해 주세요</p>
              <ul className="mt-1 list-disc pl-5">
                {changes.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </>
          )}
          {advice && <p className="mt-1 text-ink-soft">💡 {advice}</p>}
        </div>
      )}
    </div>
  );
}
