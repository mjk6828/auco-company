"use client";

import { useState } from "react";
import { Modal } from "@/shared/ui";
import { useKitDraft } from "../hooks/useKitDraft";
import { EXAMPLE_WISHES, MAX_GOAL, goalProblem } from "../model/kitDraft";
import type { KitDraft } from "../types";

/** ✨ 말로 만들기: one or two sentences → a draft kit, opened in the 🎁 preview. Nothing is made here. */
export function KitWishDialog({
  initialGoal,
  onDrafted,
  onClose,
}: {
  initialGoal: string;
  onDrafted: (draft: KitDraft, goal: string) => void;
  onClose: () => void;
}) {
  const [goal, setGoal] = useState(initialGoal);
  const { busy, error, draft, stop } = useKitDraft();
  const why = goalProblem(goal);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || why) return;
    const d = await draft(goal);
    if (d) onDrafted(d, goal);
  }

  return (
    // closing while it works unmounts the hook, which aborts the request
    <Modal title="✨ 말로 만들기" onClose={onClose} width={560}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <label className="flex flex-col gap-1">
          <span className="label">어떤 일을 맡기고 싶어요?</span>
          <textarea
            className="input min-h-24"
            autoFocus
            maxLength={MAX_GOAL}
            disabled={busy}
            placeholder="한두 문장이면 돼요. 예: 매주 화요일에 캠핑 블로그 글 하나 올리고 싶어"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
          <span className="text-right text-xs text-ink-soft">{goal.length}/{MAX_GOAL}</span>
        </label>
        <div className="flex flex-wrap gap-2">
          {EXAMPLE_WISHES.map((w) => (
            <button
              key={w}
              type="button"
              className="rounded-full bg-cream px-3 py-1 text-xs transition hover:bg-[#ffe9c7] disabled:opacity-50"
              disabled={busy}
              onClick={() => setGoal(w)}
            >
              💡 {w}
            </button>
          ))}
        </div>
        <p className="rounded-2xl bg-cream px-3 py-2 text-xs text-ink-soft">
          AI가 팀 이름·직원·레시피 초안을 만들어 미리 보기로 보여 줘요. 고친 뒤 <b>만들기</b>를 눌러야 생겨요. claude 사용량이 조금 들어요.
        </p>
        {busy && (
          <p className="flex items-center gap-2 rounded-2xl bg-[#eef6ff] px-3 py-2 text-sm text-[#2f7fc1]" role="status">
            <span className="animate-bounce" aria-hidden>🧑‍💼</span>팀을 꾸리는 중… (보통 1분 안팎)
          </p>
        )}
        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          {busy ? (
            <button type="button" className="btn btn-ghost" onClick={stop}>
              ■ 그만두기
            </button>
          ) : (
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              취소
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy || why !== null} title={why ?? undefined}>
            {busy ? "✨ 만드는 중…" : "✨ 초안 만들기"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
