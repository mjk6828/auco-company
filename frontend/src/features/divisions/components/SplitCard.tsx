"use client";

import { useState } from "react";
import { divisionsApi } from "../api";
import { MAX_PART_BODY, MAX_TEAMS, MAX_TITLE, afterLabel, draftOf, draftProblem, removePart, toggleAfter } from "../model/board";
import type { DivisionIssue, PartDraft } from "../types";

/** ✋ The head's split, for the owner: change teams, titles, bodies and order, then ▶ 나누기. Keyed by split_key. */
export function SplitCard({
  issue,
  teamName,
  onChanged,
}: {
  issue: DivisionIssue;
  teamName: (id: number) => string;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [parts, setParts] = useState<PartDraft[]>(() => draftOf(issue.parts));
  const [summary, setSummary] = useState(issue.split_summary ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = draftProblem(parts);

  async function run(call: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await call();
      setEditing(false);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const set = (i: number, change: Partial<PartDraft>) => setParts((ps) => ps.map((p, j) => (j === i ? { ...p, ...change } : p)));
  const free = issue.office_ids.filter((o) => !parts.some((p) => p.office_id === o));
  return (
    <section className="space-y-2 rounded-2xl border-2 border-[#ffb38a] bg-[#fffaf6] p-3">
      <div className="flex items-center gap-2">
        <h4 className="flex-1 font-display text-sm">✋ 나누기 안 (본부장 제안)</h4>
        {!editing && (
          <button className="btn btn-ghost !px-3 !py-1 text-xs" onClick={() => setEditing(true)}>✏️ 고치기</button>
        )}
      </div>
      {editing ? (
        <textarea className="input min-h-12 text-sm" value={summary} onChange={(e) => setSummary(e.target.value)} aria-label="요약" />
      ) : (
        summary && <p className="text-sm text-ink-soft">{summary}</p>
      )}
      <ol className="space-y-2">
        {parts.map((p, i) => (
          <li key={i} className="space-y-1 rounded-xl bg-white p-2 text-sm">
            {editing ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">{i + 1}.</span>
                  <select
                    className="input !w-auto !py-0.5"
                    value={p.office_id}
                    onChange={(e) => set(i, { office_id: Number(e.target.value) })}
                    aria-label={`${i + 1}번 몫의 팀`}
                  >
                    {issue.office_ids.map((o) => (
                      <option key={o} value={o}>{teamName(o)}</option>
                    ))}
                  </select>
                  <button
                    className="ml-auto text-xs text-ink-soft hover:text-[#d14b4b]"
                    onClick={() => setParts(removePart(parts, i))}
                    aria-label={`${i + 1}번 몫 빼기`}
                  >
                    빼기
                  </button>
                </div>
                <input
                  className="input !py-1"
                  value={p.title}
                  maxLength={MAX_TITLE}
                  onChange={(e) => set(i, { title: e.target.value })}
                  aria-label={`${i + 1}번 몫 제목`}
                />
                <textarea
                  className="input min-h-16 !py-1 text-sm"
                  value={p.body}
                  maxLength={MAX_PART_BODY}
                  onChange={(e) => set(i, { body: e.target.value })}
                  aria-label={`${i + 1}번 몫 설명`}
                />
                {i > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-ink-soft">✅ 뒤에 시작:</span>
                    {parts.slice(0, i).map((_, a) => (
                      <label key={a} className="flex items-center gap-1">
                        <input type="checkbox" checked={p.after.includes(a)} onChange={() => setParts(toggleAfter(parts, i, a))} />
                        {a + 1}번
                      </label>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">{i + 1}. {teamName(p.office_id)}</span>
                  <span className="text-[11px] text-ink-soft">{afterLabel(p.after)}</span>
                </div>
                <div>{p.title}</div>
                {p.body && <p className="whitespace-pre-wrap break-words text-xs text-ink-soft">{p.body}</p>}
              </>
            )}
          </li>
        ))}
      </ol>
      {editing && parts.length < MAX_TEAMS && free.length > 0 && (
        <button
          className="btn btn-ghost !py-1 text-xs"
          onClick={() => setParts([...parts, { office_id: free[0], title: "", body: "", after: [] }])}
        >
          ＋ 몫 더하기
        </button>
      )}
      <p className="text-xs text-ink-soft">
        ▶ 나누기를 누르면 몫마다 그 팀 📌 이슈가 생기고 바로 팀 회의가 열려요. 순서가 있는 팀은 앞 팀 이슈를 ✅ 완료한 뒤에 시작해요.
        팀 업무 계획은 지금처럼 팀마다 확인한 뒤에 실행돼요.
      </p>
      {editing && problem && <p className="text-sm text-[#b58300]">{problem}</p>}
      {error && <p className="text-sm text-red-500">{error}</p>}
      <div className="flex justify-end gap-2">
        {editing ? (
          <>
            <button
              className="btn btn-ghost"
              onClick={() => {
                setParts(draftOf(issue.parts));
                setSummary(issue.split_summary ?? "");
                setEditing(false);
              }}
            >
              취소
            </button>
            <button
              className="btn btn-primary"
              disabled={busy || !!problem}
              onClick={() => run(() => divisionsApi.revise(issue.id, summary, parts, issue.split_key ?? ""))}
            >
              저장
            </button>
          </>
        ) : (
          <button
            className="btn btn-primary"
            disabled={busy}
            onClick={() => run(() => divisionsApi.approve(issue.id, issue.split_key ?? ""))}
          >
            ▶ 나누기
          </button>
        )}
      </div>
    </section>
  );
}
