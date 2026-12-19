"use client";

import { useState } from "react";
import { Avatar, type Employee } from "@/features/staff";
import { TASK_STATUS, kindTag } from "@/features/work";
import { issuesApi } from "../api";
import { useIssueDetail } from "../hooks/useIssueDetail";
import {
  MAX_NOTE,
  MAX_ROUNDS,
  PRIORITY_LABEL,
  STATUS_LABEL,
  actionsFor,
  meetingCalls,
  meetingsOf,
} from "../model/board";
import { canCloseOnGitHub, canPostReport, canRefresh, closedOnGitHub, githubHref } from "../model/github";
import type { Issue, MeetingNote } from "../types";
import { GitHubReportPost } from "./GitHubReportPost";
import { PlanCard } from "./PlanCard";

/** One issue: what it is, the buttons for the owner, the minutes, the plan, the report. Keyed by issue id. */
export function IssueDetailView({
  issue: boardIssue,
  employees,
  onChanged,
}: {
  issue: Issue;
  employees: Employee[];
  onChanged: (issue: Issue) => void;
}) {
  const { detail, error: loadError } = useIssueDetail(boardIssue.id, boardIssue.office_id);
  const issue = detail?.issue ?? boardIssue;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rounds, setRounds] = useState(1);
  const [memo, setMemo] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const [closeOnGitHub, setCloseOnGitHub] = useState(false); // ✅ 완료's checkbox: off unless the owner ticks it
  const can = actionsFor(issue.status);
  const lead = employees.find((e) => e.is_lead);
  const names = new Map(employees.map((e) => [e.id, e]));

  async function act(call: () => Promise<Issue>) {
    setBusy(true);
    setError(null);
    try {
      onChanged(await call());
      setMemo("");
      setConfirmClose(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** ✅ 완료, then (if ticked) close the GitHub issue. Done here stays done when GitHub says no: 다시 닫기 is there. */
  async function finish() {
    setBusy(true);
    setError(null);
    try {
      onChanged(await issuesApi.finish(issue.id));
      if (closeOnGitHub && issue.github) {
        try {
          onChanged(await issuesApi.githubClose(issue.id));
        } catch (err) {
          setError(`완료했어요. 하지만 GitHub 이슈는 닫지 못했어요: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const s = STATUS_LABEL[issue.status];
  const colleagues = Math.max(0, employees.length - 1);
  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className={`rounded-full px-2 py-0.5 font-bold ${s.cls}`}>{s.label}</span>
          <span className="text-ink-soft">{PRIORITY_LABEL[issue.priority]}</span>
          {issue.meetings > 0 && <span className="text-ink-soft">회의 {issue.meetings}번</span>}
          {issue.github && <GitHubLinkBadge issue={issue} />}
          {issue.parent_id != null && (
            <span className="rounded-full bg-[#e8f8ee] px-2 py-0.5 text-[#2f8a4f]" title="본부 이슈를 나눈 이 팀의 몫이에요. 본부 보드에서 전체를 볼 수 있어요.">
              🏢 본부 이슈의 {(issue.part_index ?? 0) + 1}번 몫
            </span>
          )}
        </div>
        <h3 className="mt-1 font-display text-lg">{issue.title}</h3>
        {issue.body && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink-soft">{issue.body}</p>}
        {issue.notes.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs">
            {issue.notes.map((n, i) => (
              <li key={i} className="rounded-xl bg-[#fff8ea] px-2 py-1">📝 {n}</li>
            ))}
          </ul>
        )}
      </div>

      {issue.parent_id != null && issue.status === "review" && (
        <p className="rounded-2xl bg-[#fff8ea] p-3 text-xs text-ink-soft">
          🏢 ✅ 완료하면 이 몫이 끝난 것으로 보고, 이 팀 보고를 받아 다음 팀이 시작해요.
        </p>
      )}

      {issue.handoff && issue.handoff.length > 0 && (
        <details className="rounded-2xl border-2 border-line bg-white p-3 text-sm">
          <summary className="cursor-pointer font-display text-sm">📨 앞 팀 보고 {issue.handoff.length}개 (팀 회의에 넘겨요)</summary>
          {issue.handoff.map((h, i) => (
            <div key={i} className="mt-2">
              <div className="text-xs font-bold">{h.team}</div>
              <p className="whitespace-pre-wrap break-words text-xs text-ink-soft">{h.text}</p>
            </div>
          ))}
        </details>
      )}

      {issue.github && canRefresh(issue) && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
          <button
            className="btn btn-ghost !px-3 !py-1 text-xs"
            disabled={busy}
            onClick={() => act(() => issuesApi.githubRefresh(issue.id))}
          >
            🔄 GitHub 내용 다시 가져오기
          </button>
          <span>
            {issue.status === "open"
              ? "제목·설명을 GitHub의 지금 내용으로 바꿔요."
              : "처리를 시작한 뒤라 제목·설명은 그대로 두고 GitHub 상태만 확인해요."}
          </span>
        </div>
      )}

      {issue.status === "failed" && issue.failure && (
        <p className="rounded-2xl bg-[#ffeaea] p-3 text-sm text-[#b23b3b]">😵 {issue.failure}</p>
      )}

      {/* the owner's buttons */}
      <div className="space-y-2 rounded-2xl bg-[#f7f5fb] p-3">
        {can.start && (
          lead ? (
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn btn-primary" disabled={busy} onClick={() => act(() => issuesApi.start(issue.id, rounds))}>
                📋 이슈 처리
              </button>
              <label className="flex items-center gap-1 text-sm">
                의견
                <select className="input !w-auto !py-1" value={rounds} onChange={(e) => setRounds(Number(e.target.value))}>
                  {Array.from({ length: MAX_ROUNDS }, (_, i) => i + 1).map((r) => (
                    <option key={r} value={r}>{r}바퀴</option>
                  ))}
                </select>
              </label>
              <span className="text-xs text-ink-soft">
                👑 {lead.name}이(가) 회의를 열어요 · claude 약 {meetingCalls(colleagues, rounds)}번
              </span>
            </div>
          ) : (
            <p className="text-sm text-ink-soft">👑 팀장이 없어요. 직원을 눌러 &quot;팀장 맡기기&quot;를 먼저 해 주세요.</p>
          )
        )}
        {can.finish && (
          <div className="flex flex-wrap items-center gap-3">
            <button className="btn btn-primary" disabled={busy} onClick={finish}>
              ✅ 완료
            </button>
            {issue.github && issue.github.state !== "closed" && (
              <label className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={closeOnGitHub} onChange={(e) => setCloseOnGitHub(e.target.checked)} />
                🐙 GitHub 이슈 #{issue.github.number}도 닫기
              </label>
            )}
          </div>
        )}
        {canCloseOnGitHub(issue) && (
          <button className="btn btn-ghost" disabled={busy} onClick={() => act(() => issuesApi.githubClose(issue.id))}>
            🐙 GitHub 이슈 #{issue.github?.number} 닫기
          </button>
        )}
        {can.rethink && (
          <div className="space-y-1.5">
            <textarea
              className="input min-h-16 text-sm"
              value={memo}
              maxLength={MAX_NOTE}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="다시 회의할 때 팀에게 전할 말 (선택)"
              aria-label="다시 회의 메모"
            />
            <button className="btn btn-ghost" disabled={busy || !lead} onClick={() => act(() => issuesApi.rethink(issue.id, memo))}>
              🔁 다시 회의
            </button>
          </div>
        )}
        {can.close &&
          (confirmClose ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>진행 중인 회의·업무를 모두 취소하고 닫을까요?</span>
              <button className="btn btn-danger" disabled={busy} onClick={() => act(() => issuesApi.close(issue.id))}>닫기</button>
              <button className="btn btn-ghost" onClick={() => setConfirmClose(false)}>아니요</button>
            </div>
          ) : (
            <button className="text-sm text-ink-soft underline-offset-2 hover:underline" onClick={() => setConfirmClose(true)}>
              🗂️ 이슈 닫기
            </button>
          ))}
        {!Object.values(can).some(Boolean) && <p className="text-sm text-ink-soft">끝난 이슈예요.</p>}
        {error && <p className="text-sm text-red-500">{error}</p>}
      </div>

      {loadError && <p className="text-sm text-red-500">{loadError}</p>}

      {issue.report && (
        <section>
          <h4 className="mb-1 font-display text-sm">📝 팀장 보고</h4>
          <p className="whitespace-pre-wrap break-words rounded-2xl border-2 border-line bg-white p-3 text-sm">{issue.report}</p>
          {canPostReport(issue) && (
            <div className="mt-2">
              <GitHubReportPost
                key={issue.github?.commented_at ?? "never"}
                issue={issue}
                leadName={employees.find((e) => e.id === issue.lead_id)?.name}
                onChanged={onChanged}
              />
            </div>
          )}
        </section>
      )}

      {issue.plan && detail && (
        <PlanCard
          key={`${issue.id}-${issue.meetings}-${issue.status}`}
          issue={issue}
          employees={employees}
          progress={detail.progress}
          taskIds={detail.plan_tasks}
          tasks={detail.tasks}
          onChanged={onChanged}
        />
      )}

      {detail && detail.minutes.length > 0 && (
        <section className="space-y-3">
          <h4 className="font-display text-sm">🗣️ 회의록</h4>
          {meetingsOf(detail.minutes).map((m) => (
            <div key={m.meeting} className="space-y-2">
              {issue.meetings > 1 && <div className="text-center text-[11px] text-ink-soft">— {m.meeting}번째 회의 —</div>}
              {m.notes.map((n) => (
                <Note key={n.id} note={n} who={names.get(n.speaker_id)} />
              ))}
            </div>
          ))}
        </section>
      )}

      {detail && detail.tasks.length > 0 && (
        <section>
          <h4 className="mb-1 font-display text-sm">🧾 이 이슈의 업무 ({detail.tasks.length})</h4>
          <ul className="space-y-1 text-xs">
            {detail.tasks.map((t) => (
              <li key={t.id} className="flex items-center gap-1.5">
                <span className={`rounded-full px-1.5 py-0.5 font-bold ${TASK_STATUS[t.status].cls}`}>{TASK_STATUS[t.status].label}</span>
                <span>{kindTag(t.kind)?.label}</span>
                <span className="text-ink-soft">{names.get(t.employee_id)?.name ?? "(나간 직원)"}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const NOTE_KIND: Record<MeetingNote["kind"], string> = { open: "개회", opinion: "", close: "정리" };

function Note({ note, who }: { note: MeetingNote; who?: Employee }) {
  const tag = NOTE_KIND[note.kind];
  return (
    <div className="flex items-start gap-2">
      <div className="shrink-0">
        {who ? <Avatar {...who} size={28} crown={note.kind !== "opinion"} /> : <span className="text-xl">👤</span>}
      </div>
      <div className="min-w-0 flex-1 rounded-2xl rounded-tl-sm border-2 border-line bg-white px-3 py-2">
        <div className="text-[11px] text-ink-soft">
          <span className="font-display text-ink">{who?.name ?? "(나간 직원)"}</span>
          {tag && <span> · {tag}</span>}
          {note.kind === "opinion" && note.round > 1 && <span> · {note.round}바퀴</span>}
        </div>
        <p className="whitespace-pre-wrap break-words text-sm">{note.text}</p>
      </div>
    </div>
  );
}

/** 🐙 #12 → the GitHub page (only a github.com issue URL becomes a link). */
function GitHubLinkBadge({ issue }: { issue: Issue }) {
  if (!issue.github) return null;
  const href = githubHref(issue.github.url);
  const label = `🐙 ${issue.github.repo}#${issue.github.number}`;
  return (
    <>
      {href ? (
        <a
          className="rounded-full bg-[#f1eefa] px-2 py-0.5 text-ink-soft underline"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {label}
        </a>
      ) : (
        <span className="rounded-full bg-[#f1eefa] px-2 py-0.5 text-ink-soft">{label}</span>
      )}
      {closedOnGitHub(issue) && <span className="rounded-full bg-[#eeeeee] px-2 py-0.5 text-ink-soft">GitHub에서 닫힘</span>}
    </>
  );
}
