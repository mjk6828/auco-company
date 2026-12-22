"use client";

import { useRef, useState } from "react";
import { workflowApi } from "../api";
import { useGrantKinds } from "../hooks/useGrantKinds";
import { useReadiness } from "../hooks/useReadiness";
import { offerPicks, readinessSummary, unrememberable, withPicks } from "../model/grants";
import { recipeBody } from "../model/recipe";
import type { Workflow } from "../types";

const LOOK = {
  loading: "bg-[#f7f9ff]",
  ok: "bg-[#e6f7ee]",
  asks: "bg-[#fff3d6]",
  unknown: "bg-[#f0eef5]",
} as const;

/**
 * 🧪 사람이 없을 때도 돌까요?: where the recipe's last few runs asked for approval, and 🔑 늘 허용 고르기 to remember
 * some of them on their steps (saved with the recipe). A warning only: scheduling and 🤖 still go on. What was asked
 * comes from agent input: text only.
 */
export function ReadinessBox({
  workflow: w,
  unsaved = false,
  onSaved,
}: {
  workflow: Workflow;
  /** The editor has changes not saved yet: saving here would throw them out of step, so picking waits. */
  unsaved?: boolean;
  onSaved?: (w: Workflow) => void;
}) {
  const { readiness, error } = useReadiness(w.id, w.version);
  const { kinds } = useGrantKinds();
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const sending = useRef(false);
  const summary = readinessSummary(readiness);
  const picks = offerPicks(readiness, kinds);
  const stuck = unrememberable(readiness);
  const keyOf = (p: { node: string; grant: string }) => `${p.node}\u0000${p.grant}`;
  // only what is still offered: after a refetch a ticked ask may be covered or gone
  const chosen = picks.filter((p) => picked.includes(keyOf(p)));

  async function save() {
    if (sending.current || unsaved || !chosen.length) return;
    sending.current = true;
    setBusy(true);
    setNote(null);
    try {
      const { draft, skipped } = withPicks(w, chosen);
      const saved = await workflowApi.update(w.id, w.version, recipeBody(draft));
      onSaved?.(saved);
      setPicking(false);
      setPicked([]);
      const added = chosen.length - skipped;
      setNote(
        `🔑 ${added}개를 늘 허용했어요. 다음 실행부터 그 단계에서는 묻지 않아요.` +
          (skipped ? ` ${skipped}개는 단계가 없거나 허락이 꽉 차서 못 넣었어요.` : "") +
          // the server turns 🤖 back to confirm when a step's grants change
          (w.publish_stage === "auto" && saved.publish_stage !== "auto" ? " 🤖 자동 올리기는 확인 후 올리기로 돌아갔어요." : ""),
      );
    } catch (err) {
      setNote((err as Error).message);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <section className={`flex flex-col gap-1.5 rounded-2xl px-3 py-2 text-xs ${LOOK[summary.state]}`} aria-label="사람이 없을 때도 돌까요?">
      <p className="font-display text-sm">🧪 사람이 없을 때도 돌까요?</p>
      {error ? (
        <p className="text-[#c24a4a]">{error}</p>
      ) : (
        <>
          <p>{summary.title}</p>
          {summary.lines.length > 0 && (
            <ul className="flex flex-col gap-0.5">
              {summary.lines.map((l) => (
                <li key={l} className="break-words">
                  {l}
                </li>
              ))}
            </ul>
          )}
          {summary.state === "asks" && stuck.joined > 0 && (
            <p className="text-ink-soft">
              🧹 {stuck.joined}가지는 명령을 이어 붙여서 기억할 수 없어요. 하나씩 실행하게 지시를 고치면 기억할 수 있어요.
            </p>
          )}
          {summary.state === "asks" && stuck.other > 0 && (
            <p className="text-ink-soft">
              🙋 {stuck.other}가지는 늘 허용으로 기억할 수 없어요(지우기·올리기 같은 명령, 파일 고치기 등). 그때그때 물어봐요.
            </p>
          )}
          {summary.state === "asks" && picks.length > 0 && !picking && (
            <button
              type="button"
              className="btn btn-ghost self-start !px-3 !py-1 text-xs"
              disabled={unsaved}
              title={unsaved ? "먼저 💾 저장해 주세요" : "물어본 것 중에서 그 단계에서는 늘 허용할 것을 골라요"}
              onClick={() => setPicking(true)}
            >
              🔑 늘 허용 고르기
            </button>
          )}
          {summary.state === "asks" && picks.length > 0 && unsaved && (
            <p className="text-ink-soft">편집기에 저장하지 않은 바뀐 곳이 있어요. 먼저 💾 저장하면 여기서 고를 수 있어요.</p>
          )}
          {picking && picks.length > 0 && (
            <div className="flex flex-col gap-1.5 rounded-xl bg-white p-2">
              <ul className="flex flex-col gap-1">
                {picks.map((p) => {
                  const k = keyOf(p);
                  return (
                    <li key={k}>
                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={picked.includes(k)}
                          onChange={(e) => setPicked((list) => (e.target.checked ? [...list, k] : list.filter((x) => x !== k)))}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block break-words">
                            &quot;{p.step}&quot; 단계에서는 늘 <b className="break-all">{p.label}</b>
                          </span>
                          <span className="block whitespace-pre-wrap break-words text-ink-soft">{p.plain}</span>
                          <details>
                            <summary className="cursor-pointer text-ink-soft">자세히</summary>
                            <span className="block break-all font-mono">{p.summary}</span>
                          </details>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  className="btn btn-primary !px-3 !py-1 text-xs"
                  disabled={busy || unsaved || chosen.length === 0}
                  onClick={save}
                >
                  ✅ 고른 것 늘 허용
                </button>
                <button
                  type="button"
                  className="btn btn-ghost !px-3 !py-1 text-xs"
                  disabled={busy}
                  onClick={() => {
                    setPicking(false);
                    setPicked([]);
                  }}
                >
                  그만두기
                </button>
              </div>
            </div>
          )}
          {summary.state !== "loading" && summary.state !== "ok" && (
            <p className="text-ink-soft">경고일 뿐이에요. 그대로 두어도 예약·자동 올리기는 돼요.</p>
          )}
        </>
      )}
      {note && (
        <p className="text-ink" role="status">
          {note}
        </p>
      )}
    </section>
  );
}
