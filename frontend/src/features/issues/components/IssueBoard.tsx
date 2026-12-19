"use client";

import { useState } from "react";
import type { Employee } from "@/features/staff";
import { issuesApi } from "../api";
import { MAX_BODY, MAX_TITLE, PRIORITY_LABEL, STATUS_LABEL, byColumn, needsOwner } from "../model/board";
import { closedOnGitHub, githubBadge } from "../model/github";
import type { Issue, Priority } from "../types";
import { GitHubImport } from "./GitHubImport";
import { IssueDetailView } from "./IssueDetailView";

/** 📌 The office's issue board (side panel): post an issue, see them by stage, open one. */
export function IssueBoard({
  officeId,
  employees,
  issues,
  error,
  onChanged,
  onClose,
}: {
  officeId: number;
  employees: Employee[];
  issues: Issue[];
  error: string | null;
  onChanged: (issue: Issue) => void;
  onClose: () => void;
}) {
  const [openId, setOpenId] = useState<number | null>(null);
  const [writing, setWriting] = useState(false);
  const [importing, setImporting] = useState(false);
  const open = issues.find((i) => i.id === openId);

  return (
    <aside className="drawer-in card flex h-full flex-col overflow-hidden">
      <div className="relative flex items-center gap-2 bg-gradient-to-b from-[#fff4e4] to-white p-4">
        {open ? (
          <button className="btn btn-ghost !px-3 !py-1 text-sm" onClick={() => setOpenId(null)} aria-label="이슈 보드로">
            ← 보드
          </button>
        ) : (
          <span className="text-2xl" aria-hidden>📌</span>
        )}
        <h2 className="font-display text-xl">이슈 보드</h2>
        <button className="absolute right-3 top-2 text-2xl text-ink-soft hover:text-ink" onClick={onClose} aria-label="닫기">×</button>
      </div>

      <div className="flex-1 overflow-y-auto border-t-2 border-line p-4">
        {open ? (
          <IssueDetailView key={open.id} issue={open} employees={employees} onChanged={onChanged} />
        ) : (
          <div className="space-y-4">
            {writing ? (
              <NewIssueForm
                officeId={officeId}
                onDone={(i) => {
                  setWriting(false);
                  if (i) {
                    onChanged(i);
                    setOpenId(i.id);
                  }
                }}
              />
            ) : importing ? (
              <GitHubImport
                officeId={officeId}
                onImported={(list) => list.forEach(onChanged)}
                onClose={() => setImporting(false)}
              />
            ) : (
              <div className="flex gap-2">
                <button className="btn btn-primary flex-1" onClick={() => setWriting(true)}>✏️ 새 이슈 등록</button>
                <button className="btn btn-ghost" onClick={() => setImporting(true)}>🐙 GitHub에서 가져오기</button>
              </div>
            )}
            {error && <p className="text-sm text-red-500">{error}</p>}
            {issues.length === 0 && !writing && !importing && (
              <p className="rounded-2xl bg-[#fff8ea] p-3 text-sm text-ink-soft">
                아직 이슈가 없어요. 팀에 맡길 일을 적으면 👑 팀장이 회의실에서 팀원들과 상의해 업무를 나눠요.
              </p>
            )}
            {byColumn(issues)
              .filter((c) => c.issues.length > 0)
              .map((c) => (
                <section key={c.key}>
                  <h3 className="mb-1.5 font-display text-sm text-ink-soft">
                    {c.title} <span className="text-xs">{c.issues.length}</span>
                  </h3>
                  <ul className="space-y-2">
                    {c.issues.map((i) => (
                      <li key={i.id}>
                        <IssueRow issue={i} lead={employees.find((e) => e.id === i.lead_id)} onOpen={() => setOpenId(i.id)} />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
          </div>
        )}
      </div>
    </aside>
  );
}

function IssueRow({ issue, lead, onOpen }: { issue: Issue; lead?: Employee; onOpen: () => void }) {
  const s = STATUS_LABEL[issue.status];
  return (
    <button
      onClick={onOpen}
      className={`w-full rounded-2xl border-2 bg-white p-3 text-left transition hover:-translate-y-0.5 ${
        needsOwner(issue) ? "border-[#ffb38a]" : "border-line"
      }`}
    >
      <div className="flex items-start gap-2">
        <span className="flex-1 text-sm font-bold">{issue.title}</span>
        {issue.priority !== "normal" && <span className="shrink-0 text-[11px]">{PRIORITY_LABEL[issue.priority]}</span>}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className={`rounded-full px-2 py-0.5 font-bold ${s.cls}`}>{s.label}</span>
        {lead && <span className="text-ink-soft">👑 {lead.name}</span>}
        {issue.plan && <span className="text-ink-soft">업무 {issue.plan.tasks.length}개</span>}
        {issue.parent_id != null && (
          <span className="rounded-full bg-[#e8f8ee] px-2 py-0.5 text-[#2f8a4f]">🏢 본부 몫 {(issue.part_index ?? 0) + 1}</span>
        )}
        {githubBadge(issue) && (
          <span className="rounded-full bg-[#f1eefa] px-2 py-0.5 text-ink-soft">
            {githubBadge(issue)}
            {closedOnGitHub(issue) && " · GitHub에서 닫힘"}
          </span>
        )}
      </div>
    </button>
  );
}

function NewIssueForm({ officeId, onDone }: { officeId: number; onDone: (issue: Issue | null) => void }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await issuesApi.post(officeId, { title, body, priority }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2 rounded-2xl border-2 border-line bg-white p-3">
      <label className="label" htmlFor="issue-title">제목</label>
      <input
        id="issue-title"
        className="input"
        value={title}
        maxLength={MAX_TITLE}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="예: 로그인 페이지에 비밀번호 찾기 추가"
        autoFocus
      />
      <label className="label" htmlFor="issue-body">설명 (팀이 알아야 할 것)</label>
      <textarea
        id="issue-body"
        className="input min-h-24"
        value={body}
        maxLength={MAX_BODY}
        onChange={(e) => setBody(e.target.value)}
        placeholder="무엇을, 왜, 어디까지 하면 되는지 적어 주세요"
      />
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="우선순위">
        {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={priority === p}
            className={`rounded-full border-2 px-3 py-0.5 text-sm ${priority === p ? "border-brand bg-[#fff1ec]" : "border-line bg-white"}`}
            onClick={() => setPriority(p)}
          >
            {PRIORITY_LABEL[p]}
          </button>
        ))}
      </div>
      {error && <p className="text-sm text-red-500">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={() => onDone(null)}>취소</button>
        <button className="btn btn-primary" disabled={busy || !title.trim()}>📌 등록</button>
      </div>
    </form>
  );
}
