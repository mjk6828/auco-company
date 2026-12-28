"use client";

import { useEffect, useState } from "react";
import { ApiError } from "@/shared/api";
import { workApi } from "../api";
import { formatLeft, isClipped, isSiteRule, plainLine, revealHidden, riskHints, secondsLeft, toolLabel } from "../model/approval";
import { JOINED_NOTE, UNSEEN_NOTE, allStepsButtonText, stepButtonText, stepRemember } from "../model/stepGrant";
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
 * "❗ 승인 요청": what the employee wants to do in plain words (the command itself under 자세히), and allow / deny /
 * always allow (for one site: "이 사이트는 늘 허용").
 * Everything shown comes from the agent: text only, never HTML.
 */
export function ApprovalCard({
  approval,
  name,
  workdir,
  onDecided,
}: {
  approval: Approval;
  /** Employee name, for the heading. */
  name: string;
  /** The office folder, to tell paths inside it from paths outside. */
  workdir?: string;
  /** Decided here, or found already closed (404/409): take the card away. `note`: allowed, but "늘 허용"
   * could not be remembered (why, from the server). The card goes away with the live update, so whoever lists the
   * cards keeps the note on screen until the owner has read it. */
  onDecided: (id: number, note?: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const now = useNow(1000);
  const left = secondsLeft(approval, now);
  const expired = left === 0;
  const hints = riskHints(approval, workdir);
  const shown = revealHidden(approval.detail || approval.summary);
  const rule = approval.rule ? revealHidden(approval.rule).text : null;
  const plain = revealHidden(plainLine(approval));
  const site = isSiteRule(approval.rule);
  // 🔑 a recipe step's request: remember it on that step only (never when hidden characters are in what was asked)
  const onStep = shown.hidden || plain.hidden ? null : stepRemember(approval);
  const onAll = onStep && allStepsButtonText(onStep);

  async function decide(allow: boolean, remember = false, rememberOn: "step" | "all" | null = null) {
    setBusy(true);
    setError(null);
    try {
      if (rememberOn && onStep && onStep.kind !== "joined") {
        const answer = await (rememberOn === "all" ? workApi.allowOnAllSteps : workApi.allowOnStep)(approval.id, onStep.grant);
        onDecided(approval.id, answer.note || undefined);
        return;
      }
      const answer = await workApi.decide(approval.id, allow, remember);
      onDecided(approval.id, answer.note || undefined);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 409)) {
        onDecided(approval.id); // already answered, expired or the task ended: nothing left to decide
        return;
      }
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
            {left === null
              ? "⏳ 답하지 않으면 잠시 뒤 자동으로 거절돼요"
              : left > 0
                ? `⏳ ${formatLeft(left)} 안에 답하지 않으면 자동으로 거절돼요`
                : "⏳ 시간이 지나 자동으로 거절되는 중이에요"}
          </div>
        </div>
      </div>

      <p className="mt-2 whitespace-pre-wrap break-words font-display text-base leading-snug">{plain.text}</p>

      {/* hidden characters: open from the start, what is shown may not be what runs */}
      <details className="mt-2" open={shown.hidden || plain.hidden}>
        <summary className="cursor-pointer text-xs text-ink-soft">자세히 (실제로 하려는 내용)</summary>
        {/* always scrollable: nothing of the command may be out of reach when deciding */}
        <pre
          tabIndex={0}
          aria-label="실행하려는 내용"
          className={`mt-2 overflow-y-auto whitespace-pre-wrap break-all rounded-xl bg-[#3d3a4b] px-3 py-2 font-mono text-xs leading-relaxed text-[#f6f3ff] ${
            showAll ? "max-h-96" : "max-h-40"
          }`}
        >
          {shown.text}
        </pre>
        <div className="mt-1 flex items-center gap-2 text-[11px] text-ink-soft">
          <button type="button" className="underline" onClick={() => setShowAll((v) => !v)}>
            {showAll ? "작게 보기" : "크게 보기"}
          </button>
        </div>
      </details>
      {isClipped(approval.detail) && (
        <p className="mt-1 text-xs text-ink-soft">✂️ 너무 길어 앞부분만 보여요. 잘 모르겠으면 거절해 주세요.</p>
      )}
      {(shown.hidden || plain.hidden) && (
        <p className="mt-1 rounded-xl bg-[#ffeaea] px-3 py-1.5 text-xs text-[#d14b4b]">
          ⚠️ 화면에 안 보이는 문자가 들어 있어요(⟨U+…⟩로 표시). 보이는 것과 실제 실행이 다를 수 있어요.
        </p>
      )}

      {hints.length > 0 && (
        <ul className="mt-2 space-y-0.5 rounded-xl bg-[#fff0e6] px-3 py-1.5 text-xs text-[#b5542b]">
          {hints.map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ul>
      )}

      {approval.step?.unseen && <p className="mt-2 rounded-xl bg-[#fff0e6] px-3 py-1.5 text-xs text-[#b5542b]">{UNSEEN_NOTE}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary flex-1 !py-1.5 !text-sm" disabled={busy || expired} onClick={() => decide(true)}>
          ✅ 허용
        </button>
        <button type="button" className="btn btn-ghost flex-1 !py-1.5 !text-sm" disabled={busy || expired} onClick={() => decide(false)}>
          🚫 거절
        </button>
      </div>
      {onStep && onStep.kind !== "joined" && (
        <button
          type="button"
          className="btn btn-ghost mt-2 w-full !py-1.5 text-left !text-sm"
          disabled={busy || expired}
          onClick={() => decide(true, false, "step")}
          title="이 레시피의 이 단계를 돌릴 때만 묻지 않아요. 다른 업무·다른 단계에서는 그대로 물어요. 레시피 편집기의 🔑 줄에서 뺄 수 있어요. 🤖 자동 올리기를 켠 레시피는 확인 후 올리기로 돌아가요."
        >
          {stepButtonText(onStep)}
        </button>
      )}
      {onAll && (
        <button
          type="button"
          className="btn btn-ghost mt-2 w-full !py-1.5 text-left !text-sm"
          disabled={busy || expired}
          onClick={() => decide(true, false, "all")}
          title="이 레시피의 모든 단계에서 묻지 않아요. 다른 업무에서는 그대로 물어요. 레시피 편집기의 🔑 줄에서 단계마다 뺄 수 있어요. 🤖 자동 올리기를 켠 레시피는 확인 후 올리기로 돌아가요."
        >
          {onAll}
        </button>
      )}
      {onStep?.kind === "joined" && <p className="mt-2 text-[11px] text-ink-soft">🧹 {JOINED_NOTE}</p>}
      {approval.can_remember && rule && !shown.hidden && site ? (
        <button
          type="button"
          className="btn btn-ghost mt-2 w-full !py-1.5 !text-sm"
          disabled={busy || expired}
          onClick={() => decide(true, true)}
          title={`다음부터 이 직원은 이 사이트를 묻지 않고 읽어요. 정보 수정에서 지울 수 있어요. (${rule})`}
        >
          🌐 이 사이트는 늘 허용
        </button>
      ) : approval.can_remember && rule && !shown.hidden ? (
        <button
          type="button"
          className="mt-2 w-full rounded-xl border-2 border-dashed border-[#f5d48a] px-2 py-1.5 text-left text-xs text-ink-soft hover:border-brand disabled:opacity-50"
          disabled={busy || expired}
          onClick={() => decide(true, true)}
          title="다음부터 이 직원은 똑같은 것을 묻지 않고 바로 해요. 정보 수정에서 지울 수 있어요."
        >
          📌 허용하고 다음부터 묻지 않기: <span className="break-all font-mono">{rule}</span>
        </button>
      ) : (
        <p className="mt-2 text-[11px] text-ink-soft">이 요청은 한 번씩만 허용할 수 있어요.</p>
      )}
      {error && <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
    </section>
  );
}
