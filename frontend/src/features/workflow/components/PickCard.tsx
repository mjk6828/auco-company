"use client";

import { useId, useState } from "react";
import type { ToPick, WorkflowNode } from "../types";

/** The longest line of the owner's own (backend MAX_OWN_PICK). */
const MAX_OWN = 200;

/** 🙋 The editor's switch under ✋: the owner picks one thing from this step's result. */
export function ChooseBox({
  node,
  onChange,
}: {
  node: WorkflowNode;
  onChange: (patch: Pick<WorkflowNode, "choose" | "auto_pick">) => void;
}) {
  return (
    <>
      <label className="ml-6 flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={!!node.choose} onChange={(e) => onChange({ choose: e.target.checked, auto_pick: false })} />
        <span>
          🙋 끝나면 하나 고르기
          <span className="block text-[11px] text-ink-soft">
            고른 것을 그 뒤 모든 단계에 알려 줘요(마지막 단계에서는 쓸 곳이 없어요). 버튼으로 고르려면 지시에 &quot;끝에 ## 후보를 두고 1. 이름 — 이유로 적어
            주세요&quot;를 넣어요. 후보가 없으면 직접 적어요.
          </span>
        </span>
      </label>
      {node.choose && (
        <label className="ml-12 flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={!!node.auto_pick} onChange={(e) => onChange({ auto_pick: e.target.checked })} />
          <span>
            ⭐ 앱이 알아서 고르기
            <span className="block text-[11px] text-ink-soft">
              첫 번째 후보로 바로 이어 해요. 지시에 &quot;가장 좋은 것부터 적어 주세요&quot;를 넣어 두면 좋아요. 후보가 없으면 멈추고 물어봐요.
            </span>
          </span>
        </label>
      )}
    </>
  );
}

/** Opened by a button that went away: the keyboard goes on from here. */
function focusOnce(el: HTMLElement | null) {
  el?.focus();
}

/** 🙋 A step waiting for the owner's pick: its report, what it offers, or the owner's own line (the report and the
 * offers are agent output: text only). Choosing marks it; the button sends it. */
export function PickCard({
  ask,
  from,
  report,
  busy,
  onPick,
  again = false,
  onClose,
  problem,
}: {
  ask: ToPick;
  from: string;
  report: string;
  busy: boolean;
  onPick: (pick: { choice: number; task_id: number } | { text: string }) => void;
  /** 🙋 다른 후보로 또 하기: the run is over, the pick starts a new one. */
  again?: boolean;
  onClose?: () => void;
  /** Why the last try was refused. */
  problem?: string | null;
}) {
  const [chosen, setChosen] = useState<number | "own" | null>(ask.offers.length ? null : "own");
  const [own, setOwn] = useState("");
  const name = useId();
  const ready = chosen === "own" ? own.trim() !== "" : chosen !== null;

  function send() {
    if (!ready || chosen === null) return;
    onPick(chosen === "own" ? { text: own.trim() } : { choice: chosen, task_id: ask.task_id });
  }

  return (
    <section className="card flex flex-col gap-3 border-2 border-[#ffb7cd] p-4" aria-label="고르기">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-lg outline-none" tabIndex={again ? -1 : undefined} ref={again ? focusOnce : undefined}>
          {again ? "🙋 이번에는 무엇으로 할까요?" : "🙋 하나를 골라 주세요"}
        </h3>
        {onClose && (
          <button type="button" className="btn btn-ghost !py-1" onClick={onClose}>
            닫기
          </button>
        )}
      </div>
      {again && (
        <p className="text-sm text-ink-soft">
          {from}의 결과는 그대로 쓰고, 그 뒤 단계만 새 실행으로 해요. 지금 보는 실행과 결과물은 그대로 남아요. 다만 작업 폴더에
          같은 이름으로 저장하는 파일은 새 내용으로 바뀔 수 있어요.
        </p>
      )}
      <pre className="max-h-[45vh] overflow-auto whitespace-pre-wrap break-words font-sans rounded-2xl bg-[#fffaf3] p-3 text-sm leading-relaxed">
        {report}
      </pre>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm text-ink-soft">{from}의 결과에서 무엇으로 이어 할까요?</legend>
        {ask.offers.map((o, i) => (
          <label
            key={i}
            className={`flex cursor-pointer items-start gap-2 rounded-2xl border-2 px-3 py-2 ${
              chosen === i + 1 ? "border-[#ff8f70] bg-[#fff4ea]" : "border-line bg-white"
            }`}
          >
            <input type="radio" className="mt-1" name={name} checked={chosen === i + 1} onChange={() => setChosen(i + 1)} />
            <span className="min-w-0 break-words">
              <span className="font-display">{o.name}</span>
              {o.picked && <span className="ml-2 rounded-full bg-[#f3efff] px-2 py-0.5 text-[11px]">이미 고름</span>}
              {o.why && <span className="block text-sm text-ink-soft">{o.why}</span>}
            </span>
          </label>
        ))}
        <label
          className={`flex cursor-pointer flex-wrap items-center gap-2 rounded-2xl border-2 px-3 py-2 ${
            chosen === "own" ? "border-[#ff8f70] bg-[#fff4ea]" : "border-line bg-white"
          }`}
        >
          <input type="radio" name={name} checked={chosen === "own"} onChange={() => setChosen("own")} />
          <span className="text-sm">✏️ 직접 적기</span>
          <input
            className="input min-w-0 flex-1 basis-48 text-sm"
            value={own}
            maxLength={MAX_OWN}
            aria-label="직접 적기"
            placeholder="예: 2027년 최저임금"
            onFocus={() => setChosen("own")}
            onChange={(e) => setOwn(e.target.value)}
          />
        </label>
      </fieldset>
      <button type="button" className="btn btn-primary self-start" disabled={busy || !ready} onClick={send}>
        {again ? "▶ 이걸로 또 하기" : "▶ 이걸로 이어 하기"}
      </button>
      {problem && <p className="text-sm text-[#d14b4b]" role="alert">{problem}</p>}
    </section>
  );
}
