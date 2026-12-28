"use client";

import type { Employee } from "@/features/staff";
import { MAX_PROMPT, cannotConnect, childrenOf, connect, disconnect, removeNode, setNode } from "../model/graph";
import type { GrantKind, Readiness, WorkflowDraft } from "../types";
import { ChooseBox } from "./PickCard";
import { StepGrants } from "./StepGrants";

/** 살펴보기 (drawing): the picked node's employee, order, ✋ check, and which nodes it hands on to. */
export function NodeInspector({
  draft,
  nodeId,
  employees,
  problems,
  kinds = [],
  kindsError = null,
  readiness = null,
  cleared = false,
  onChange,
  onDone,
}: {
  draft: WorkflowDraft;
  nodeId: string;
  employees: Employee[];
  problems: string[];
  /** 🔑 the app's bundles and what the recipe's runs asked. */
  kinds?: GrantKind[];
  /** The bundles could not be loaded (why). */
  kindsError?: string | null;
  readiness?: Readiness | null;
  /** 🔑 its grants went because its employee changed. */
  cleared?: boolean;
  onChange: (d: WorkflowDraft) => void;
  onDone: () => void;
}) {
  const node = draft.nodes.find((n) => n.id === nodeId);
  if (!node) return null;
  const next = childrenOf(draft.edges, node.id);
  const others = draft.nodes.filter((n) => n.id !== node.id);
  const nameOf = (id: number | null) => employees.find((e) => e.id === id)?.name ?? "직원 없음";
  const missing = node.employee_id !== null && !employees.some((e) => e.id === node.employee_id);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-lg">🔎 노드 살펴보기</h3>
        <button type="button" className="btn btn-ghost !px-2 !py-1 text-xs" onClick={onDone}>
          닫기
        </button>
      </div>

      {problems.length > 0 && (
        <ul className="rounded-2xl bg-[#ffecec] px-3 py-2 text-xs text-[#c24a4a]">
          {problems.map((p) => (
            <li key={p}>⚠️ {p}</li>
          ))}
        </ul>
      )}

      <label className="flex flex-col gap-1">
        <span className="label">맡을 직원</span>
        <select
          className="input"
          value={missing ? "" : (node.employee_id ?? "")}
          onChange={(e) => onChange(setNode(draft, node.id, { employee_id: e.target.value ? Number(e.target.value) : null }))}
        >
          <option value="">— 골라 주세요 —</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name} {e.role_emoji} {e.role}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1">
        <span className="label">할 일 (내가 쓰는 지시)</span>
        <textarea
          className="input min-h-36 resize-y text-sm"
          value={node.prompt}
          maxLength={MAX_PROMPT}
          placeholder="예: {주제}에 대해 자료를 찾아 notes.md에 정리해 줘"
          onChange={(e) => onChange(setNode(draft, node.id, { prompt: e.target.value }))}
        />
        <span className="text-[11px] text-ink-soft">
          {"{주제}"}처럼 중괄호로 빈칸을 두면 ▶ 실행할 때 채워요. 앞 노드의 결과 보고는 자동으로 붙어요. ({node.prompt.length}/{MAX_PROMPT})
        </span>
      </label>

      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={node.confirm}
          onChange={(e) => onChange(setNode(draft, node.id, { confirm: e.target.checked, choose: false, auto_pick: false }))}
        />
        <span>
          ✋ 넘기기 전에 내가 확인
          <span className="block text-[11px] text-ink-soft">끝나면 멈추고, 결과를 본 뒤 ▶ 넘기기를 눌러야 다음 노드가 시작해요.</span>
        </span>
      </label>
      {node.confirm && <ChooseBox node={node} onChange={(patch) => onChange(setNode(draft, node.id, patch))} />}

      <StepGrants
        draft={draft}
        nodeId={node.id}
        kinds={kinds}
        kindsError={kindsError}
        readiness={readiness}
        cleared={cleared}
        label="이 노드"
        onChange={onChange}
      />

      <fieldset className="flex flex-col gap-1">
        <legend className="label">다음으로 넘길 노드</legend>
        {others.length === 0 && <p className="text-xs text-ink-soft">다른 노드가 없어요.</p>}
        {others.map((o) => {
          const on = next.includes(o.id);
          const why = on ? null : cannotConnect(draft, node.id, o.id);
          return (
            <label key={o.id} className={`flex items-center gap-2 text-sm ${why ? "text-ink-soft" : ""}`} title={why ?? undefined}>
              <input
                type="checkbox"
                checked={on}
                disabled={!!why}
                onChange={() => onChange(on ? disconnect(draft, node.id, o.id) : connect(draft, node.id, o.id))}
              />
              → {nameOf(o.employee_id)} <span className="truncate text-xs text-ink-soft">{o.prompt.split("\n")[0]}</span>
              {why && <span className="ml-auto text-[10px]">({why.replace(/[.。]$/, "")})</span>}
            </label>
          );
        })}
      </fieldset>

      <button
        type="button"
        className="btn btn-ghost self-start text-sm"
        onClick={() => {
          onChange(removeNode(draft, node.id));
          onDone();
        }}
      >
        🗑️ 노드 빼기
      </button>
    </div>
  );
}
