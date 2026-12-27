"use client";

import { useState } from "react";
import { revealHidden } from "@/shared/text";
import { GRANTS_CLEARED, MAX_GRANTS, addGrant, addGrantToAll, grantChoices, grantLabel, grantsOf, isBundle, removeGrant } from "../model/grants";
import type { GrantKind, Readiness, WorkflowDraft } from "../types";

/** Chips shown before "N개 더 보기": a step can remember up to MAX_GRANTS. */
const SHOWN = 8;

/**
 * 🔑 이 단계에서 묻지 않는 일: the step's grants as chips (🗑 each) and ＋ 허락 더하기 — the app's bundles and what this
 * recipe's recent runs asked (no free text). Only for this step of this recipe, on top of the employee's 항상 허용.
 * What was asked comes from agent input: text only.
 */
export function StepGrants({
  draft,
  nodeId,
  kinds,
  kindsError = null,
  readiness,
  cleared = false,
  label,
  onChange,
}: {
  draft: WorkflowDraft;
  nodeId: string;
  kinds: GrantKind[];
  /** The bundles could not be loaded (why). */
  kindsError?: string | null;
  readiness: Readiness | null;
  /** Its employee just changed and its grants went. */
  cleared?: boolean;
  /** "2번째 단계" for screen readers. */
  label: string;
  onChange: (next: WorkflowDraft) => void;
}) {
  const [picking, setPicking] = useState(false);
  const [all, setAll] = useState(false);
  const node = draft.nodes.find((n) => n.id === nodeId);
  if (!node) return null;
  const grants = grantsOf(node);
  const hidden = grants.length > SHOWN + 1 ? grants.length - SHOWN : 0;
  const full = grants.length >= MAX_GRANTS;
  const choices = grantChoices(node, kinds, readiness);
  const bundles = choices.filter((c) => c.from === "bundle");
  const asked = choices.filter((c) => c.from === "asked");
  const add = (next: WorkflowDraft) => {
    setAll(true); // a new one goes last: never fold away what was just allowed
    onChange(next);
  };
  const rulesOf = (g: string) => (isBundle(g) ? (kinds.find((k) => k.key === g)?.rules ?? []) : [g]).map((r) => revealHidden(r).text);

  return (
    <div className="flex flex-col gap-1.5 rounded-xl bg-[#fffaf0] px-3 py-2 text-sm" role="group" aria-label={`${label} 허락`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-display text-xs" title="이 레시피의 이 단계를 돌릴 때만, 직원의 '항상 허용'에 더해 묻지 않아요">
          🔑 이 단계에서 묻지 않는 일
        </span>
        {grants.length === 0 && <span className="text-xs text-ink-soft">없어요 · 필요하면 직원이 물어봐요</span>}
        {(all || !hidden ? grants : grants.slice(0, SHOWN)).map((g) => (
          <span
            key={g}
            className="flex max-w-full items-center gap-1 rounded-full border-2 border-[#f5d48a] bg-white py-0.5 pl-2 pr-1 text-xs"
            title={rulesOf(g).join("\n")}
          >
            <span className="min-w-0 break-all">{grantLabel(g, kinds)}</span>
            <button
              type="button"
              className="rounded-full px-1 hover:bg-[#ffeee6]"
              aria-label={`${grantLabel(g, kinds)} 허락 빼기`}
              onClick={() => onChange(removeGrant(draft, nodeId, g))}
            >
              🗑
            </button>
          </span>
        ))}
        {hidden > 0 && (
          <button
            type="button"
            className="rounded-full px-2 py-0.5 text-xs text-ink-soft underline hover:bg-white"
            aria-expanded={all}
            onClick={() => setAll((v) => !v)}
          >
            {all ? "접기" : `${hidden}개 더 보기`}
          </button>
        )}
        <button
          type="button"
          className="rounded-full border-2 border-dashed border-[#f5d48a] px-2 py-0.5 text-xs text-[#a07400] hover:bg-white disabled:opacity-50"
          aria-expanded={picking}
          disabled={full && !picking}
          title={full ? `허락은 한 단계에 ${MAX_GRANTS}개까지예요.` : "앱이 정한 묶음이나 지난 실행에서 물어본 것 중에서 골라요"}
          onClick={() => setPicking((v) => !v)}
        >
          {picking ? "닫기" : "＋ 허락 더하기"}
        </button>
      </div>
      {cleared && grants.length === 0 && <p className="text-xs text-[#b58300]">{GRANTS_CLEARED}</p>}
      {picking && (
        <div className="flex flex-col gap-2 rounded-xl bg-white p-2">
          {full && <p className="text-xs text-ink-soft">허락은 한 단계에 {MAX_GRANTS}개까지예요. 하나를 빼고 더해 주세요.</p>}
          {kindsError ? (
            <p className="text-xs text-[#c24a4a]">앱이 정한 묶음을 불러오지 못했어요: {kindsError}</p>
          ) : (
            kinds.length === 0 &&
            asked.length === 0 && <p className="text-xs text-ink-soft">고를 수 있는 허락을 불러오는 중이에요…</p>
          )}
          {bundles.length > 0 && (
            <Choices
              title="앱이 정한 묶음"
              choices={bundles}
              full={full}
              onPick={(g) => add(addGrant(draft, nodeId, g))}
              onPickAll={draft.nodes.length > 1 ? (g) => add(addGrantToAll(draft, g)) : undefined}
            />
          )}
          {asked.length > 0 && (
            <Choices title="지난 실행에서 물어본 것" choices={asked} full={full} onPick={(g) => add(addGrant(draft, nodeId, g))} />
          )}
          {kinds.length > 0 && bundles.length === 0 && asked.length === 0 && (
            <p className="text-xs text-ink-soft">더할 수 있는 허락을 다 넣었어요.</p>
          )}
          <p className="text-[11px] text-ink-soft">
            git push·지우기·인터넷에서 받기처럼 위험한 일은 여기서 허락할 수 없어요. 그런 일은 그때그때 물어봐요.
          </p>
        </div>
      )}
    </div>
  );
}

function Choices({
  title,
  choices,
  full,
  onPick,
  onPickAll,
}: {
  title: string;
  choices: ReturnType<typeof grantChoices>;
  full: boolean;
  onPick: (grant: string) => void;
  /** Every step at once (only choices with `all`). */
  onPickAll?: (grant: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-[11px] text-ink-soft">{title}</p>
      <ul className="flex flex-col gap-1">
        {choices.map((c) => (
          <li key={c.grant} className="flex items-start gap-2 rounded-lg bg-[#fffaf3] px-2 py-1">
            <div className="min-w-0 flex-1">
              <p className="break-all text-xs font-bold">{c.label}</p>
              <p className="whitespace-pre-wrap break-words text-[11px] text-ink-soft">{c.about}</p>
              <details>
                <summary className="cursor-pointer text-[11px] text-ink-soft">자세히</summary>
                <ul className="mt-1 break-all font-mono text-[11px]">
                  {c.detail.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              </details>
            </div>
            <button
              type="button"
              className="btn btn-ghost !px-2 !py-0.5 text-xs"
              disabled={full}
              aria-label={`${c.label} 더하기`}
              onClick={() => onPick(c.grant)}
            >
              ＋ 더하기
            </button>
            {onPickAll && c.all && (
              <button
                type="button"
                className="btn btn-ghost !px-2 !py-0.5 text-xs"
                aria-label={`${c.label} 모든 단계에 더하기`}
                onClick={() => onPickAll(c.grant)}
              >
                모든 단계에
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
