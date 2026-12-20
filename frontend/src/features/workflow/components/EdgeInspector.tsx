"use client";

import { useState } from "react";
import type { Employee } from "@/features/staff";
import { MAX_ROUNDS, MAX_WHEN, ancestors, patchEdge, setOtherwise, setWhen } from "../model/branch";
import { connectBack, disconnect } from "../model/graph";
import type { WorkflowDraft, WorkflowEdge } from "../types";

/** 🔀 살펴보기 for the picked arrow: its condition (the owner's words), 그 밖에, ↩ 다시 하기, 지우기. A `pending` arrow
 * is one drawn back to an earlier step: it is made only once a condition is written (never a loop without one). */
export function EdgeInspector({
  draft,
  edge,
  pending = false,
  employees,
  problems,
  onChange,
  onDone,
}: {
  draft: WorkflowDraft;
  edge: WorkflowEdge;
  pending?: boolean;
  employees: Employee[];
  /** This arrow's problems (`edgeProblems`). */
  problems: string[];
  onChange: (d: WorkflowDraft) => void;
  /** Close (and, for a pending arrow, forget it). */
  onDone: () => void;
}) {
  const [typed, setTyped] = useState("");
  const byId = new Map(draft.nodes.map((n) => [n.id, n]));
  const nameOf = (nodeId: string) =>
    employees.find((e) => e.id === byId.get(nodeId)?.employee_id)?.name ?? "직원 없음";
  const from = nameOf(edge.source);
  const to = nameOf(edge.target);
  const back = ancestors(draft.edges, edge.source).has(edge.target);
  const when = pending ? typed : (edge.when ?? "");
  const { source, target } = edge;

  function write(text: string) {
    if (!pending) return onChange({ ...draft, edges: setWhen(draft.edges, source, target, text) });
    setTyped(text);
    if (text.trim()) onChange(connectBack(draft, source, target, text));
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-lg">{edge.again ? "↩ 다시 하기 화살표" : "➡️ 화살표 살펴보기"}</h3>
        <button type="button" className="btn btn-ghost !px-2 !py-1 text-xs" onClick={onDone}>
          닫기
        </button>
      </div>

      <p className="text-sm">
        <span className="font-display">{from}</span> {edge.again ? "↩" : "→"} <span className="font-display">{to}</span>
      </p>

      {pending && (
        <p className="rounded-2xl bg-[#f6f2ff] px-3 py-2 text-sm" role="status">
          ↩ 앞 단계로 돌아가는 화살표예요. 언제 다시 할지 조건을 적으면 생겨요. 조건 없이 빙글 도는 길은 만들 수 없어요.
        </p>
      )}

      {problems.length > 0 && !pending && (
        <ul className="rounded-2xl bg-[#ffecec] px-3 py-2 text-xs text-[#c24a4a]">
          {problems.map((p) => (
            <li key={p}>⚠️ {p}</li>
          ))}
        </ul>
      )}

      <label className="flex flex-col gap-1">
        <span className="label">조건 — {from}의 결과가 …이면</span>
        <input
          className="input"
          autoFocus={pending || (edge.again && !when.trim())}
          maxLength={MAX_WHEN}
          disabled={!!edge.otherwise}
          placeholder={edge.otherwise ? "그 밖에는 조건이 없어요" : "예: 고칠 점이 있으면"}
          value={edge.otherwise ? "" : when}
          onChange={(e) => write(e.target.value)}
        />
        <span className="text-[11px] text-ink-soft">
          {edge.again
            ? `조건에 맞으면 ${to}부터 다시 해요(이 화살표는 한 실행에 ${MAX_ROUNDS}번까지). 아니면 다음으로 가요.`
            : `조건을 적으면 ${from}이(가) 끝난 뒤 앱이 결과를 보고 그려 둔 길 중 하나를 골라요. 새 길은 만들지 않아요.`}{" "}
          ({when.length}/{MAX_WHEN})
        </span>
      </label>

      {!edge.again && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={!!edge.otherwise}
            onChange={(e) => onChange({ ...draft, edges: setOtherwise(draft.edges, source, target, e.target.checked) })}
          />
          <span>
            그 밖에
            <span className="block text-[11px] text-ink-soft">
              갈림길에서 아무 조건에도 맞지 않을 때 가는 길이에요. 갈림길마다 하나만.
            </span>
          </span>
        </label>
      )}

      {edge.again && !pending && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked
            disabled={back}
            onChange={() => onChange({ ...draft, edges: patchEdge(draft.edges, source, target, { again: false }) })}
          />
          <span>
            ↩ 다시 하기
            <span className="block text-[11px] text-ink-soft">
              {back
                ? "앞 단계로 돌아가는 화살표는 ↩ 다시 하기로만 그릴 수 있어요."
                : `${to}이(가) 이제 앞 단계가 아니에요. 끄면 앞으로 가는 보통 화살표가 돼요.`}
            </span>
          </span>
        </label>
      )}

      <button
        type="button"
        className="btn btn-ghost self-start text-sm"
        onClick={() => {
          if (!pending) onChange(disconnect(draft, source, target));
          onDone();
        }}
      >
        🗑️ 화살표 빼기
      </button>
    </div>
  );
}
