"use client";

import { Avatar, type Employee } from "@/features/staff";
import { type RecipeDiff, changeLabel, promptStart } from "../model/aiDraft";
import { MAX_ROUNDS, MAX_WHEN, dropEdge, edgeKey, edgeProblems, isConditional, retarget, setWhen, whenOf } from "../model/branch";
import { MAX_NODES, MAX_PROMPT, setNode } from "../model/graph";
import { addAgain, againOf, cannotAddAgain, chainOf, insertStep, moveStep, orderOf, removeStep } from "../model/steps";
import type { GrantKind, Readiness, WorkflowDraft } from "../types";
import { ChooseBox } from "./PickCard";
import { StepGrants } from "./StepGrants";

/** 📋 단계 목록: the recipe as step cards, top to bottom in running order. A one-line recipe can be reordered here
 * (↑ ↓ ＋ 🗑, the picture is drawn again) and a card can get ↩ 다시 하기 rows ("이 단계 결과가 [조건]이면 → [앞 단계]부터
 * 다시"); with branches only each card's employee, order and ✋ change (its 🔀 paths are shown, drawn in 🧩).
 * After 💬 말로 고치기, `marks` (the app's own before/after comparison) show what is new, changed or gone. */
export function StepList({
  draft,
  employees,
  problems,
  marks = null,
  kinds = [],
  kindsError = null,
  readiness = null,
  cleared = [],
  onChange,
}: {
  draft: WorkflowDraft;
  employees: Employee[];
  /** 🔑 the app's bundles and what the recipe's runs asked (for ＋ 허락 더하기). */
  kinds?: GrantKind[];
  /** The bundles could not be loaded (why). */
  kindsError?: string | null;
  readiness?: Readiness | null;
  /** 🔑 steps whose grants went because their employee changed. */
  cleared?: string[];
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
  const arrows = edgeProblems(draft);
  const nameAt = (stepId: string) => employees.find((e) => e.id === byId.get(stepId)?.employee_id)?.name ?? "직원 없음";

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
          갈래나 갈림길이 있는 레시피는 순서와 길을 🧩 그림에서 바꿔요. 여기서는 단계마다 담당·지시·✋만 고칠 수 있어요.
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
                  className="input field-sizing-content max-h-96 min-h-20 resize-y text-sm"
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
                    onChange={(e) => onChange(setNode(draft, id, { confirm: e.target.checked, choose: false, auto_pick: false }), id)}
                  />
                  ✋ 이 단계 끝나면 내가 확인
                </label>
                {n.confirm && <ChooseBox node={n} onChange={(patch) => onChange(setNode(draft, id, patch), id)} />}
                <StepGrants
                  draft={draft}
                  nodeId={id}
                  kinds={kinds}
                  kindsError={kindsError}
                  readiness={readiness}
                  cleared={cleared.includes(id)}
                  label={`${i + 1}번째 단계`}
                  onChange={(next) => onChange(next, id)}
                />
                {chain &&
                  againOf(draft, id).map((e) => {
                    const wrong = arrows[edgeKey(e)] ?? [];
                    const taken = new Set(againOf(draft, id).map((x) => x.target));
                    return (
                      <div
                        key={edgeKey(e)}
                        className={`flex flex-col gap-1 rounded-xl px-3 py-2 text-sm ${wrong.length ? "bg-[#ffecec]" : "bg-[#f6f2ff]"}`}
                        role="group"
                        aria-label={`${i + 1}번째 단계 ↩ 다시 하기`}
                      >
                        <div className="flex flex-wrap items-center gap-1">
                          <span>↩ 이 단계 결과가</span>
                          <input
                            className="input !w-auto min-w-[160px] flex-1 !py-0.5 text-sm"
                            maxLength={MAX_WHEN}
                            autoFocus={!(e.when ?? "").trim()}
                            placeholder="고칠 점이 있으면"
                            aria-label={`${i + 1}번째 단계 ↩ 다시 하기 조건`}
                            value={e.when ?? ""}
                            onChange={(ev) => onChange({ ...draft, edges: setWhen(draft.edges, id, e.target, ev.target.value) }, id)}
                          />
                          <span>이면 →</span>
                          <select
                            className="input !w-auto !py-0.5 text-sm"
                            aria-label={`${i + 1}번째 단계 ↩ 돌아갈 단계`}
                            value={e.target}
                            onChange={(ev) => onChange({ ...draft, edges: retarget(draft.edges, id, e.target, ev.target.value) }, id)}
                          >
                            {order.slice(0, i).map((t, j) =>
                              t === e.target || !taken.has(t) ? (
                                <option key={t} value={t}>
                                  {j + 1}. {nameAt(t)}
                                </option>
                              ) : null,
                            )}
                          </select>
                          <span>
                            부터 다시 (최대 {MAX_ROUNDS}번), {i < order.length - 1 ? "아니면 다음으로" : "아니면 끝"}
                          </span>
                          <button
                            type="button"
                            className="ml-auto rounded-full px-2 text-xs text-ink-soft hover:bg-white"
                            aria-label={`${i + 1}번째 단계 ↩ 다시 하기 빼기`}
                            onClick={() => onChange({ ...draft, edges: dropEdge(draft.edges, id, e.target) }, id)}
                          >
                            ✕ 빼기
                          </button>
                        </div>
                        {wrong.map((p) => (
                          <p key={p} className="text-xs text-[#c24a4a]">
                            ⚠️ {p}
                          </p>
                        ))}
                      </div>
                    );
                  })}
                {chain && cannotAddAgain(draft, id) === null && (
                  <button
                    type="button"
                    className="self-start rounded-full border-2 border-dashed border-[#c9b8ff] px-3 py-0.5 text-xs text-[#6b4fd8] hover:bg-[#f6f2ff]"
                    title="이 단계 결과를 보고 조건에 맞으면 앞 단계부터 다시 하게 해요"
                    aria-label={`${i + 1}번째 단계에 ↩ 다시 하기 넣기`}
                    onClick={() => onChange(addAgain(draft, id), id)}
                  >
                    ＋ ↩ 다시 하기
                  </button>
                )}
                {!chain && draft.edges.some((e) => e.source === id && (isConditional(e) || e.again)) && (
                  <p className="rounded-xl bg-[#f6f2ff] px-3 py-2 text-xs">
                    🔀 갈림길:{" "}
                    {draft.edges
                      .filter((e) => e.source === id)
                      .map((e) => `${e.again ? "↩ " : ""}${e.otherwise ? "그 밖에" : whenOf(e) ? `'${whenOf(e)}'` : "(조건 없음)"} → ${nameAt(e.target)}`)
                      .join(" · ")}
                  </p>
                )}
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
