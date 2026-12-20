"use client";

import { Avatar, type Employee } from "@/features/staff";
import { type RecipeDiff, changeLabel, promptStart } from "../model/aiDraft";
import { MAX_NODES, MAX_PROMPT, setNode } from "../model/graph";
import { chainOf, insertStep, moveStep, orderOf, removeStep } from "../model/steps";
import type { WorkflowDraft } from "../types";

/** 📋 단계 목록: the recipe as step cards, top to bottom in running order. A one-line recipe can be reordered here
 * (↑ ↓ ＋ 🗑, the picture is drawn again); with branches only each card's employee, order and ✋ change.
 * After 💬 말로 고치기, `marks` (the app's own before/after comparison) show what is new, changed or gone. */
export function StepList({
  draft,
  employees,
  problems,
  marks = null,
  onChange,
}: {
  draft: WorkflowDraft;
  employees: Employee[];
  /** Per-step problems (`problems(...).nodes`). */
  problems: Record<string, string[]>;
  marks?: RecipeDiff | null;
  /** `step`: the card the owner changed. */
  onChange: (next: WorkflowDraft, step?: string) => void;
}) {
  const chain = chainOf(draft.nodes, draft.edges);
  const order = chain ?? orderOf(draft.nodes, draft.edges);
  const byId = new Map(draft.nodes.map((n) => [n.id, n]));
  const result = draft.deliverable && byId.has(draft.deliverable) ? draft.deliverable : (order.at(-1) ?? null);
  const full = draft.nodes.length >= MAX_NODES;
  const fallback = employees[0]?.id ?? null;

  const insert = (at: number) =>
    chain && !full && (
      <button
        type="button"
        className="self-center rounded-full border-2 border-dashed border-line px-3 py-0.5 text-xs text-ink-soft hover:border-brand hover:text-brand"
        aria-label={at >= order.length ? "맨 끝에 단계 넣기" : `${at + 1}번째 자리에 단계 넣기`}
        onClick={() => onChange(insertStep(draft, at, fallback))}
      >
        ＋ 단계 넣기
      </button>
    );

  return (
    <div className="flex flex-col gap-2">
      {!chain && (
        <p className="rounded-2xl bg-[#eef6ff] px-3 py-2 text-sm" role="note">
          갈래가 있는 레시피는 순서를 🧩 그림에서 바꿔요. 여기서는 단계마다 담당·지시·✋만 고칠 수 있어요.
        </p>
      )}
      {order.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-line bg-white p-6 text-center text-sm text-ink-soft">
          <p className="text-3xl">📋</p>
          <p>아직 단계가 없어요. 첫 단계를 넣고 누가 무엇을 할지 적어 주세요.</p>
          {employees.length === 0 && <p>사무실에 직원이 없어요. 먼저 채용해 주세요.</p>}
        </div>
      )}
      <ol className="flex flex-col gap-2">
        {order.map((id, i) => {
          const n = byId.get(id)!;
          const person = employees.find((e) => e.id === n.employee_id);
          const issues = problems[id] ?? [];
          const mark = marks?.steps[id];
          return (
            <li key={id} className="flex flex-col gap-2">
              {i > 0 && insert(i)}
              <div
                className={`card flex flex-col gap-2 p-3 ${issues.length ? "ring-2 ring-[#ffb3b3]" : mark ? "ring-2 ring-[#c9b8ff]" : ""}`}
                role="group"
                aria-label={`${i + 1}번째 단계`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand font-display text-sm text-white">
                    {i + 1}
                  </span>
                  {person ? <Avatar {...person} size={24} /> : <span className="text-xl">🙂</span>}
                  <select
                    className="input !w-auto !py-1 text-sm"
                    aria-label={`${i + 1}번째 단계 담당`}
                    value={person ? person.id : ""}
                    onChange={(e) =>
                      onChange(setNode(draft, id, { employee_id: e.target.value ? Number(e.target.value) : null }), id)
                    }
                  >
                    <option value="">— 담당 골라 주세요 —</option>
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name} {e.role_emoji} {e.role}
                      </option>
                    ))}
                  </select>
                  {mark && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${mark.kind === "new" ? "bg-[#e3f7ea] text-[#2f9461]" : "bg-[#f0ecff] text-[#6b4fd8]"}`}
                    >
                      {changeLabel(mark)}
                    </span>
                  )}
                  {id === result && (
                    <span className="rounded-full bg-[#fff1c9] px-2 py-0.5 text-xs" title="이 단계의 결과가 결과물이에요">
                      🎁 결과물
                    </span>
                  )}
                  <span className="ml-auto flex gap-1">
                    <button
                      type="button"
                      className="btn btn-ghost !px-2 !py-0.5 text-xs"
                      aria-label={`${i + 1}번째 단계 위로`}
                      disabled={!chain || i === 0}
                      onClick={() => onChange(moveStep(draft, id, -1))}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost !px-2 !py-0.5 text-xs"
                      aria-label={`${i + 1}번째 단계 아래로`}
                      disabled={!chain || i === order.length - 1}
                      onClick={() => onChange(moveStep(draft, id, 1))}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost !px-2 !py-0.5 text-xs"
                      aria-label={`${i + 1}번째 단계 지우기`}
                      title={order.length <= 1 ? "마지막 하나 남은 단계는 지울 수 없어요" : undefined}
                      disabled={!chain || order.length <= 1}
                      onClick={() => onChange(removeStep(draft, id))}
                    >
                      🗑
                    </button>
                  </span>
                </div>
                <textarea
                  className="input min-h-20 resize-y text-sm"
                  aria-label={`${i + 1}번째 단계 지시`}
                  value={n.prompt}
                  maxLength={MAX_PROMPT}
                  placeholder="예: {주제}에 대해 자료를 찾아 notes.md에 정리해 줘"
                  onChange={(e) => onChange(setNode(draft, id, { prompt: e.target.value }), id)}
                />
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={n.confirm}
                    onChange={(e) => onChange(setNode(draft, id, { confirm: e.target.checked }), id)}
                  />
                  ✋ 이 단계 끝나면 내가 확인
                </label>
                {issues.length > 0 && (
                  <ul className="text-xs text-[#c24a4a]">
                    {issues.map((p) => (
                      <li key={p}>⚠️ {p}</li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {chain && !full && (
        <button
          type="button"
          className="btn btn-ghost self-center text-sm"
          onClick={() => onChange(insertStep(draft, order.length, fallback))}
        >
          {order.length === 0 ? "＋ 첫 단계 넣기" : "＋ 단계 넣기"}
        </button>
      )}
      {marks && marks.removed.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-2xl bg-[#fff0f0] px-3 py-2 text-sm text-[#b04a4a]">
          {marks.removed.map((r) => (
            <li key={r.id}>🗑 빠짐: {promptStart(r.prompt)}</li>
          ))}
        </ul>
      )}
      {full && <p className="text-center text-xs text-ink-soft">단계는 {MAX_NODES}개까지예요.</p>}
      <p className="text-center text-[11px] text-ink-soft">
        {"{주제}"}처럼 중괄호로 빈칸을 두면 ▶ 돌릴 때 채워요. 앞 단계의 결과 보고는 다음 단계에 자동으로 붙어요.
      </p>
    </div>
  );
}
