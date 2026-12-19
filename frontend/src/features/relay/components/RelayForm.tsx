"use client";

import { useRef, useState } from "react";
import type { Employee } from "@/features/staff";
import { MAX_PROMPT, MAX_STEPS, MAX_TITLE, MIN_STEPS, addStep, draftProblem, moveStep, removeStep, setStep } from "../model/relay";
import type { RelayDraft } from "../types";

/** 새 이어 달리기: who does what, in order. Each order is the owner's own words; the previous result goes along. */
export function RelayForm({
  employees,
  initial,
  onStart,
  onCancel,
}: {
  employees: Employee[];
  initial: RelayDraft;
  onStart: (draft: RelayDraft) => Promise<void>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false); // a double Enter before React re-renders must not start two relays
  const [error, setError] = useState<string | null>(null);
  const problem = draftProblem(draft, employees.map((e) => e.id));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (problem || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onStart({ ...draft, title: draft.title.trim(), steps: draft.steps.map((s) => ({ ...s, prompt: s.prompt.trim() })) });
    } catch (err) {
      setError(err instanceof Error ? err.message : "출발하지 못했어요.");
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <div>
        <label className="label" htmlFor="relay-title">제목 (비우면 첫 단계 할 일로)</label>
        <input
          id="relay-title"
          className="input"
          value={draft.title}
          maxLength={MAX_TITLE}
          placeholder="예: 로그인 화면 점검"
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      </div>

      <ol className="space-y-2">
        {draft.steps.map((step, i) => (
          <li key={i} className="rounded-2xl border-2 border-line bg-white p-3">
            <div className="mb-2 flex items-center gap-2">
              <span className="font-display text-sm">{i + 1}단계</span>
              <select
                className="input !w-auto flex-1 !py-1"
                aria-label={`${i + 1}단계 직원`}
                value={step.employee_id}
                onChange={(e) => setDraft(setStep(draft, i, { employee_id: Number(e.target.value) }))}
              >
                <option value={0}>직원 고르기</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.role_emoji} {e.name} ({e.role})
                  </option>
                ))}
              </select>
              <button type="button" className="btn btn-ghost !px-2 !py-0.5 text-xs" onClick={() => setDraft(moveStep(draft, i, -1))} disabled={i === 0} aria-label={`${i + 1}단계 위로`}>↑</button>
              <button type="button" className="btn btn-ghost !px-2 !py-0.5 text-xs" onClick={() => setDraft(moveStep(draft, i, 1))} disabled={i === draft.steps.length - 1} aria-label={`${i + 1}단계 아래로`}>↓</button>
              <button type="button" className="btn btn-ghost !px-2 !py-0.5 text-xs" onClick={() => setDraft(removeStep(draft, i))} disabled={draft.steps.length <= MIN_STEPS} aria-label={`${i + 1}단계 빼기`}>✕</button>
            </div>
            <textarea
              className="input min-h-[72px] text-sm"
              aria-label={`${i + 1}단계 할 일`}
              value={step.prompt}
              placeholder={i === 0 ? "예: 로그인 화면 코드를 읽고 문제를 찾아 docs/login-check.md에 적어 줘" : "예: 앞 단계에서 찾은 문제를 고쳐 줘"}
              onChange={(e) => setDraft(setStep(draft, i, { prompt: e.target.value }))}
            />
            {Array.from(step.prompt).length > MAX_PROMPT && <p className="text-xs text-red-500">{MAX_PROMPT}자까지 적을 수 있어요.</p>}
          </li>
        ))}
      </ol>

      <button type="button" className="btn btn-ghost w-full text-sm" onClick={() => setDraft(addStep(draft))} disabled={draft.steps.length >= MAX_STEPS}>
        ＋ 단계 추가 ({draft.steps.length}/{MAX_STEPS})
      </button>

      <label className="flex items-start gap-2 rounded-2xl bg-[#eef6ff] p-3 text-sm">
        <input type="checkbox" className="mt-1" checked={draft.confirm_each} onChange={(e) => setDraft({ ...draft, confirm_each: e.target.checked })} />
        <span>
          <span className="font-display">넘기기 전에 내가 확인</span>
          <span className="block text-xs text-ink-soft">단계가 끝날 때마다 멈춰요. 결과를 보고 ▶ 넘기기를 눌러야 다음 사람이 시작해요.</span>
        </span>
      </label>

      <p className="text-xs text-ink-soft">
        2단계부터는 앞 사람의 결과 보고가 함께 넘어가요(참고 자료일 뿐, 지시는 여기 적은 것만이에요). 단계마다 claude 사용량이 들어요.
      </p>
      {(error || problem) && (
        <p className={`text-sm ${error ? "text-red-500" : "text-ink-soft"}`} role={error ? "alert" : "status"}>
          {error ?? problem}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>취소</button>
        <button type="submit" className="btn btn-primary" disabled={!!problem || busy}>
          {busy ? "출발하는 중…" : "🏃 출발"}
        </button>
      </div>
    </form>
  );
}
