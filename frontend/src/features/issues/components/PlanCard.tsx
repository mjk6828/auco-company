"use client";

import { useState } from "react";
import { ApiError } from "@/shared/api";
import type { Employee } from "@/features/staff";
import type { Task } from "@/features/work";
import { issuesApi } from "../api";
import { ITEM_STATE, MAX_PLAN_PROMPT, planCalls, planProblem, removeItem, toggleAfter } from "../model/board";
import type { Issue, ItemState, Plan } from "../types";

/**
 * The lead's work plan. While it waits for the owner it can be edited (assignee, work order, order, drop an item)
 * and then started; afterwards it shows where each item stands. Keyed by issue round and status.
 * Plan text is the lead's (an agent's) output: shown as text, and nothing runs before the owner presses 진행.
 */
export function PlanCard({
  issue,
  employees,
  progress,
  taskIds,
  tasks,
  onChanged,
}: {
  issue: Issue;
  employees: Employee[];
  progress: ItemState[];
  taskIds: (number | null)[];
  tasks: Task[];
  onChanged: (issue: Issue) => void;
}) {
  const [draft, setDraft] = useState<Plan>(issue.plan!);
  const [dirty, setDirty] = useState(false);
  // the plan the owner is looking at; ▶ 진행 runs only that one (the server refuses a plan changed since)
  const [seenKey, setSeenKey] = useState(issue.plan!.key);
  // the server's plan this card last took in; it can lag behind our own save until the live message arrives
  const [syncedKey, setSyncedKey] = useState(issue.plan!.key);
  if (issue.plan && issue.plan.key !== syncedKey) {
    setSyncedKey(issue.plan.key);
    if (!dirty) {
      // a new plan arrived (another meeting turn, edited elsewhere) and nothing here was touched: show that one
      setSeenKey(issue.plan.key);
      setDraft(issue.plan);
    }
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editing = issue.status === "planned";
  const names = new Map(employees.map((e) => [e.id, e.name]));
  const problem = editing ? planProblem(draft, employees.map((e) => e.id)) : null;

  function change(next: Plan) {
    setDraft(next);
    setDirty(true);
  }

  async function run(approve: boolean) {
    setBusy(true);
    setError(null);
    let saving = false;
    try {
      let key = seenKey;
      if (dirty) {
        saving = true;
        const saved = await issuesApi.revisePlan(issue.id, draft, seenKey);
        saving = false;
        key = saved.plan!.key;
        setSeenKey(key);
        setDirty(false);
        onChanged(saved); // the board shows the saved plan now, even if 진행 below fails
      }
      if (approve) onChanged(await issuesApi.approve(issue.id, key));
    } catch (err) {
      if (saving && err instanceof ApiError && err.status === 409) {
        // the plan changed under these edits: drop them and take whatever plan the server has, now or when its
        // live message arrives (the `issue` this function closed over may already be out of date)
        setDirty(false);
        setSyncedKey("");
        setError(`${err.message} 지금 계획을 다시 보여드려요.`);
      } else {
        setError((err as Error).message);
      }
    } finally {
      setBusy(false);
    }
  }

  const plan = editing ? draft : issue.plan!;
  return (
    <section className="space-y-2">
      <h4 className="font-display text-sm">📋 업무 계획 {editing && <span className="text-xs text-[#d0603a]">— 확인해 주세요</span>}</h4>
      {plan.summary && <p className="whitespace-pre-wrap break-words rounded-2xl bg-[#fff8ea] p-2.5 text-sm">{plan.summary}</p>}
      {/* locked while saving: an edit made then would be lost under the saved plan */}
      <fieldset disabled={busy} className="m-0 min-w-0 border-0 p-0">
        <ol className="space-y-2">
          {plan.tasks.map((t, i) => {
            const state = progress[i];
            const task = tasks.find((x) => x.id === taskIds[i]);
            return (
              <li key={i} className="rounded-2xl border-2 border-line bg-white p-2.5">
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-display">{i + 1}.</span>
                  {editing ? (
                    <select
                      className="input !w-auto !py-0.5 text-sm"
                      aria-label={`${i + 1}번 담당자`}
                      value={t.assignee_id}
                      onChange={(e) =>
                        change({ ...draft, tasks: draft.tasks.map((x, j) => (j === i ? { ...x, assignee_id: Number(e.target.value) } : x)) })
                      }
                    >
                      {!names.has(t.assignee_id) && <option value={t.assignee_id}>(나간 직원)</option>}
                      {employees.map((e) => (
                        <option key={e.id} value={e.id}>{e.is_lead ? "👑 " : ""}{e.name}</option>
                      ))}
                    </select>
                  ) : (
                    <span className="font-bold">{names.get(t.assignee_id) ?? "(나간 직원)"}</span>
                  )}
                  {!editing && state && <span className={`ml-auto text-xs ${ITEM_STATE[state].cls}`}>{ITEM_STATE[state].label}</span>}
                  {editing && draft.tasks.length > 1 && (
                    <button className="ml-auto text-xs text-ink-soft hover:text-red-500" onClick={() => change(removeItem(draft, i))}>
                      빼기
                    </button>
                  )}
                </div>
                {editing ? (
                  <textarea
                    className="input mt-1.5 min-h-20 text-sm"
                    aria-label={`${i + 1}번 업무 내용`}
                    value={t.prompt}
                    maxLength={MAX_PLAN_PROMPT}
                    onChange={(e) =>
                      change({ ...draft, tasks: draft.tasks.map((x, j) => (j === i ? { ...x, prompt: e.target.value } : x)) })
                    }
                  />
                ) : (
                  <p className="mt-1 line-clamp-4 whitespace-pre-wrap break-words text-sm text-ink-soft" title={t.prompt}>{t.prompt}</p>
                )}
                {i > 0 && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px]">
                    <span className="text-ink-soft">먼저 끝나야 할 업무:</span>
                    {editing
                      ? Array.from({ length: i }, (_, b) => (
                          <button
                            key={b}
                            className={`rounded-full border px-1.5 ${t.after.includes(b) ? "border-brand bg-[#fff1ec]" : "border-line"}`}
                            aria-pressed={t.after.includes(b)}
                            onClick={() => change(toggleAfter(draft, i, b))}
                          >
                            {b + 1}번
                          </button>
                        ))
                      : t.after.length > 0
                        ? t.after.map((b) => <span key={b} className="rounded-full border border-line px-1.5">{b + 1}번</span>)
                        : <span className="text-ink-soft">없음</span>}
                  </div>
                )}
                {task?.result && !editing && (
                  <details className="mt-1.5 text-xs">
                    <summary className="cursor-pointer text-ink-soft">결과 보기</summary>
                    <p className="mt-1 whitespace-pre-wrap break-words">{task.result}</p>
                  </details>
                )}
              </li>
            );
          })}
        </ol>
      </fieldset>
      {editing && (
        <div className="space-y-1.5">
          {(problem || error) && <p className="text-sm text-red-500">{problem ?? error}</p>}
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" disabled={busy || !!problem} onClick={() => run(true)}>
              ▶ 진행 (claude 약 {planCalls(draft)}번)
            </button>
            {dirty && (
              <button className="btn btn-ghost" disabled={busy || !!problem} onClick={() => run(false)}>💾 고친 계획 저장</button>
            )}
          </div>
          <p className="text-xs text-ink-soft">진행을 누르기 전에는 아무 업무도 시작하지 않아요. 업무는 담당자의 평소 권한으로 돌아요.</p>
        </div>
      )}
    </section>
  );
}
