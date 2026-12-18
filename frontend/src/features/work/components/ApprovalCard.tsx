"use client";

import { useEffect, useState } from "react";
import { workApi } from "../api";
import { formatLeft, riskHints, secondsLeft, toolLabel } from "../model/approval";
import type { Approval } from "../types";

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/**
 * "❗ 승인 요청": what the employee wants to run, and allow / deny / always allow.
 * Everything shown comes from the agent: text only, never HTML.
 */
export function ApprovalCard({
  approval,
  name,
  onDecided,
}: {
  approval: Approval;
  /** Employee name, for the heading. */
  name: string;
  onDecided: (id: number) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const now = useNow(1000);
  const left = secondsLeft(approval, now);
  const hints = riskHints(approval);
  const long = approval.detail.length > 240 || approval.detail.split("\n").length > 6;

  async function decide(allow: boolean, remember = false) {
    setBusy(true);
    setError(null);
    try {
      await workApi.decide(approval.id, allow, remember);
      onDecided(approval.id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <section
      className="ask-in rounded-2xl border-2 border-[#ffd36e] bg-[#fffaf0] p-3 shadow-[0_3px_0_#f5d48a]"
      aria-label={`${name}의 승인 요청`}
    >
      <div className="flex items-center gap-2">
        <span className="text-lg" aria-hidden>🙋</span>
        <div className="min-w-0 flex-1">
          <div className="font-display text-sm">
            {name}의 질문 · {toolLabel(approval.tool)}
          </div>
          <div className="text-[11px] text-ink-soft">
            {left > 0 ? `⏳ ${formatLeft(left)} 안에 답하지 않으면 자동으로 거절돼요` : "⏳ 곧 자동으로 거절돼요"}
          </div>
        </div>
      </div>

      <pre
        className={`mt-2 whitespace-pre-wrap break-all rounded-xl bg-[#3d3a4b] px-3 py-2 font-mono text-xs leading-relaxed text-[#f6f3ff] ${
          showAll ? "max-h-72 overflow-y-auto" : "max-h-28 overflow-hidden"
        }`}
      >
        {approval.detail || approval.summary}
      </pre>
      {long && (
        <button type="button" className="mt-1 text-[11px] text-ink-soft underline" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "접기" : "전체 보기"}
        </button>
      )}

      {hints.length > 0 && (
        <ul className="mt-2 space-y-0.5 rounded-xl bg-[#fff0e6] px-3 py-1.5 text-xs text-[#b5542b]">
          {hints.map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary flex-1 !py-1.5 !text-sm" disabled={busy} onClick={() => decide(true)}>
          ✅ 허용
        </button>
        <button type="button" className="btn btn-ghost flex-1 !py-1.5 !text-sm" disabled={busy} onClick={() => decide(false)}>
          🚫 거절
        </button>
      </div>
      {approval.can_remember && approval.rule ? (
        <button
          type="button"
          className="mt-2 w-full rounded-xl border-2 border-dashed border-[#f5d48a] px-2 py-1.5 text-left text-xs text-ink-soft hover:border-brand disabled:opacity-50"
          disabled={busy}
          onClick={() => decide(true, true)}
          title="다음부터 이 직원은 똑같은 것을 묻지 않고 바로 해요. 정보 수정에서 지울 수 있어요."
        >
          📌 허용하고 다음부터 묻지 않기: <span className="font-mono">{approval.rule}</span>
        </button>
      ) : (
        <p className="mt-2 text-[11px] text-ink-soft">이 요청은 한 번씩만 허용할 수 있어요.</p>
      )}
      {error && <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
    </section>
  );
}
