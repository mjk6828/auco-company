"use client";

import { useState } from "react";
import { Modal } from "@/shared/ui";
import { useWorkflowDraft } from "../hooks/useWorkflowDraft";
import { MAX_GOAL, goalProblem } from "../model/aiDraft";
import type { AiWorkflowDraft } from "../types";

/** ＋ 새 레시피: ✨ 말로 짜기 (a one-line wish → a draft with this office's employees, opened unsaved), or an empty
 * recipe to make by hand. */
export function DraftDialog({
  officeId,
  employees,
  onDrawn,
  onBlank,
  onClose,
}: {
  officeId: number;
  /** How many employees the office has (a draft only uses them). */
  employees: number;
  onDrawn: (d: AiWorkflowDraft) => void;
  /** 빈 레시피로 직접 짤래요. */
  onBlank: () => void;
  onClose: () => void;
}) {
  const [goal, setGoal] = useState("");
  const { busy, error, draw, stop } = useWorkflowDraft(officeId);
  const why = goalProblem(goal, employees);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || why) return;
    const d = await draw(goal);
    if (d) onDrawn(d);
  }

  return (
    <Modal title="＋ 새 레시피" onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <label className="flex flex-col gap-1">
          <span className="label">어떤 일을 하고 싶어요?</span>
          <input
            className="input"
            autoFocus
            maxLength={MAX_GOAL}
            disabled={busy}
            placeholder="예: 블로그 글 주제를 받아 초안 쓰고, 검토하고, 제목 다듬기"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
          <span className="text-right text-xs text-ink-soft">
            {goal.length}/{MAX_GOAL}
          </span>
        </label>
        <p className="rounded-2xl bg-cream px-3 py-2 text-xs text-ink-soft">
          지금 직원들의 이름·직무만 보고 초안을 짜요(사무실 폴더는 보지 않아요). claude 사용량이 조금 들어요.
          초안은 저장되지 않은 새 레시피로 열리니, 단계를 읽고 고친 뒤 💾 저장해 주세요.
        </p>
        {employees === 0 && <p className="text-sm text-[#c24a4a]">{why}</p>}
        {error && (
          <p className="text-sm text-[#d14b4b]" role="alert">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {busy ? (
            <button type="button" className="btn btn-ghost" onClick={stop}>
              ■ 멈추기
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                취소
              </button>
              <button type="button" className="btn btn-ghost" onClick={onBlank} title="빈 레시피에서 단계를 하나씩 넣어요">
                빈 레시피로 직접 짤래요
              </button>
            </>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy || why !== null} title={why ?? undefined}>
            {busy ? "✨ 짜는 중…" : "✨ 짜 주세요"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
