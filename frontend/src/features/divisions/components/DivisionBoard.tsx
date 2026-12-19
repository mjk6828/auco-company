"use client";

import Link from "next/link";
import { useState } from "react";
import { Modal } from "@/shared/ui";
import { divisionsApi } from "../api";
import { useDivisionIssue, useDivisionIssues, useTeams } from "../hooks/useDivisionIssues";
import {
  MAX_BODY,
  MAX_NOTE,
  MAX_TEAMS,
  MAX_TITLE,
  PART_LABEL,
  STATUS_LABEL,
  afterLabel,
  meetingCalls,
  needsOwner,
  partStuck,
} from "../model/board";
import type { DivisionIssue, DivisionNote, Part, TeamInfo } from "../types";
import { SplitCard } from "./SplitCard";

export interface DivisionRef {
  id: number;
  name: string;
  emoji: string;
  head_office_id: number | null;
}

/** 🏢 The division's board (a dialog): post work for several teams, follow the meeting, the split and the parts. */
export function DivisionBoard({ division, onClose }: { division: DivisionRef; onClose: () => void }) {
  const { issues, error, reload } = useDivisionIssues(division.id);
  const teams = useTeams();
  const [openId, setOpenId] = useState<number | null>(null);
  const [writing, setWriting] = useState(false);
  const members = teams.filter((t) => t.division_id === division.id);
  const open = issues?.find((i) => i.id === openId);

  return (
    <Modal title={`${division.emoji} ${division.name} · 본부 이슈`} onClose={onClose} width={760}>
      {open ? (
        <div className="space-y-3">
          <button className="btn btn-ghost !px-3 !py-1 text-sm" onClick={() => setOpenId(null)}>← 본부 보드</button>
          <DivisionIssueView key={open.id} issue={open} teams={teams} headOfficeId={division.head_office_id} onChanged={reload} />
        </div>
      ) : (
        <div className="space-y-4">
          {writing ? (
            <NewDivisionIssue
              divisionId={division.id}
              members={members}
              headOfficeId={division.head_office_id}
              onDone={(i) => {
                setWriting(false);
                if (i) {
                  reload();
                  setOpenId(i.id);
                }
              }}
            />
          ) : (
            <button className="btn btn-primary w-full" onClick={() => setWriting(true)} disabled={members.length === 0}>
              ✏️ 본부 이슈 등록
            </button>
          )}
          {members.length === 0 && <p className="text-sm text-ink-soft">본부에 팀이 없어요. 로비에서 팀을 이 본부에 넣어 주세요.</p>}
          {error && <p className="text-sm text-red-500">{error}</p>}
          {issues?.length === 0 && !writing && (
            <p className="rounded-2xl bg-[#fff8ea] p-3 text-sm text-ink-soft">
              여러 팀이 같이 할 일을 적으면 👑👑 본부장이 팀장들과 상의해 팀마다 몫을 나눠요. 나눈 안은 확인한 뒤에만 팀 이슈가 돼요.
            </p>
          )}
          <ul className="space-y-2">
            {issues?.map((i) => (
              <li key={i.id}>
                <button
                  onClick={() => setOpenId(i.id)}
                  className={`w-full rounded-2xl border-2 bg-white p-3 text-left transition hover:-translate-y-0.5 ${needsOwner(i) ? "border-[#ffb38a]" : "border-line"}`}
                >
                  <div className="text-sm font-bold">{i.title}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className={`rounded-full px-2 py-0.5 font-bold ${STATUS_LABEL[i.status].cls}`}>{STATUS_LABEL[i.status].label}</span>
                    <span className="text-ink-soft">팀 {i.office_ids.length}개</span>
                    {i.parts.length > 0 && i.status !== "split_ready" && (
                      <span className="text-ink-soft">
                        몫 {i.parts.filter((p) => p.state === "done").length}/{i.parts.length} 끝남
                      </span>
                    )}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}

function NewDivisionIssue({
  divisionId,
  members,
  headOfficeId,
  onDone,
}: {
  divisionId: number;
  members: TeamInfo[];
  headOfficeId: number | null;
  onDone: (issue: DivisionIssue | null) => void;
}) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [picked, setPicked] = useState<number[]>(() => members.slice(0, MAX_TEAMS).map((t) => t.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await divisionsApi.post(divisionId, { title, body, priority: "normal", office_ids: picked }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const toggle = (id: number) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < MAX_TEAMS ? [...p, id] : p));
  return (
    <form onSubmit={submit} className="space-y-2 rounded-2xl border-2 border-line bg-white p-3">
      <label className="label" htmlFor="div-issue-title">제목</label>
      <input
        id="div-issue-title"
        className="input"
        value={title}
        maxLength={MAX_TITLE}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="예: 쇼핑몰과 유튜브 요약에 결제 넣기"
        autoFocus
      />
      <label className="label" htmlFor="div-issue-body">설명 (팀장들이 알아야 할 것)</label>
      <textarea
        id="div-issue-body"
        className="input min-h-24"
        value={body}
        maxLength={MAX_BODY}
        onChange={(e) => setBody(e.target.value)}
        placeholder="무엇을, 왜, 어디까지 하면 되는지 적어 주세요"
      />
      <div className="space-y-1">
        <span className="label">참여 팀 (최대 {MAX_TEAMS}팀)</span>
        <div className="flex flex-wrap gap-2">
          {members.map((t) => (
            <label key={t.id} className="flex items-center gap-1 rounded-full border-2 border-line px-2 py-0.5 text-sm">
              <input type="checkbox" checked={picked.includes(t.id)} onChange={() => toggle(t.id)} />
              {t.name}
              {!t.employees.some((e) => e.is_lead) && <span className="text-xs text-[#b58300]"> (팀장 없음)</span>}
            </label>
          ))}
        </div>
        <p className="text-xs text-ink-soft">
          본부 회의 claude 약 {meetingCalls(picked.length, headOfficeId != null && picked.includes(headOfficeId))}번 + 팀마다 보통 이슈 진행
        </p>
      </div>
      {error && <p className="text-sm text-red-500">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={() => onDone(null)}>취소</button>
        <button className="btn btn-primary" disabled={busy || !title.trim() || picked.length === 0}>🏢 등록</button>
      </div>
    </form>
  );
}

function DivisionIssueView({
  issue: listed,
  teams,
  headOfficeId,
  onChanged,
}: {
  issue: DivisionIssue;
  teams: TeamInfo[];
  headOfficeId: number | null;
  onChanged: () => void;
}) {
  const { detail, error: loadError, reload } = useDivisionIssue(listed.id);
  const issue = detail?.issue ?? listed;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [memo, setMemo] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const teamName = (id: number | null) => teams.find((t) => t.id === id)?.name ?? "(닫힌 팀)";
  const headTeam = teams.find((t) => t.id === headOfficeId);
  const head = headTeam?.employees.find((e) => e.is_lead);

  async function act(call: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await call();
      setMemo("");
      setConfirmClose(false);
      reload(); // don't wait for the live message (the socket may be down)
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const s = STATUS_LABEL[issue.status];
  const final = issue.status === "done" || issue.status === "closed";
  const again = issue.status === "split_ready" || (issue.status === "failed" && issue.failed_in === "meeting");
  const collectAgain = issue.status === "review" || (issue.status === "failed" && issue.failed_in === "collect");
  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className={`rounded-full px-2 py-0.5 font-bold ${s.cls}`}>{s.label}</span>
          <span className="text-ink-soft">참여: {issue.office_ids.map(teamName).join(", ")}</span>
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

      {issue.status === "failed" && issue.failure && (
        <p className="rounded-2xl bg-[#ffeaea] p-3 text-sm text-[#b23b3b]">😵 {issue.failure}</p>
      )}

      <div className="space-y-2 rounded-2xl bg-[#f7f5fb] p-3">
        {issue.status === "open" &&
          (head ? (
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn btn-primary" disabled={busy} onClick={() => act(() => divisionsApi.start(issue.id))}>
                📋 본부 처리
              </button>
              <span className="text-xs text-ink-soft">
                👑👑 {head.name}({headTeam?.name})이(가) 본부 회의를 열어요 · claude 약{" "}
                {meetingCalls(issue.office_ids.length, headOfficeId != null && issue.office_ids.includes(headOfficeId))}번
              </span>
            </div>
          ) : (
            <p className="text-sm text-ink-soft">본부장 팀이나 그 팀의 👑 팀장이 없어요. 로비의 ✏️ 본부 설정에서 먼저 정해 주세요.</p>
          ))}
        {(again || collectAgain) && (
          <div className="space-y-1.5">
            <textarea
              className="input min-h-16 text-sm"
              value={memo}
              maxLength={MAX_NOTE}
              onChange={(e) => setMemo(e.target.value)}
              placeholder={again ? "다시 회의할 때 팀장들에게 전할 말 (선택)" : "다시 모을 때 본부장에게 전할 말 (선택)"}
              aria-label="메모"
            />
            <div className="flex flex-wrap gap-2">
              {issue.status === "review" && (
                <button className="btn btn-primary" disabled={busy} onClick={() => act(() => divisionsApi.finish(issue.id))}>
                  ✅ 완료
                </button>
              )}
              {again && (
                <button className="btn btn-ghost" disabled={busy} onClick={() => act(() => divisionsApi.start(issue.id, memo))}>
                  🔁 다시 회의
                </button>
              )}
              {collectAgain && (
                <button className="btn btn-ghost" disabled={busy} onClick={() => act(() => divisionsApi.recollect(issue.id, memo))}>
                  🔁 다시 모으기
                </button>
              )}
            </div>
          </div>
        )}
        {!final &&
          (confirmClose ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>본부 회의와 아직 안 끝난 팀 이슈를 모두 닫을까요?</span>
              <button className="btn btn-danger" disabled={busy} onClick={() => act(() => divisionsApi.close(issue.id))}>닫기</button>
              <button className="btn btn-ghost" onClick={() => setConfirmClose(false)}>아니요</button>
            </div>
          ) : (
            <button className="text-sm text-ink-soft underline-offset-2 hover:underline" onClick={() => setConfirmClose(true)}>
              🗂️ 본부 이슈 닫기
            </button>
          ))}
        {final && <p className="text-sm text-ink-soft">끝난 본부 이슈예요.</p>}
        {error && <p className="text-sm text-red-500">{error}</p>}
      </div>
      {loadError && <p className="text-sm text-red-500">{loadError}</p>}

      {issue.report && (
        <section>
          <h4 className="mb-1 font-display text-sm">📝 본부 보고</h4>
          <p className="whitespace-pre-wrap break-words rounded-2xl border-2 border-line bg-white p-3 text-sm">{issue.report}</p>
        </section>
      )}

      {issue.status === "split_ready" && issue.split_key && (
        <SplitCard key={issue.split_key} issue={issue} teamName={teamName} onChanged={() => (reload(), onChanged())} />
      )}

      {issue.parts.length > 0 && issue.status !== "split_ready" && (
        <Parts issue={issue} busy={busy} act={act} />
      )}

      {detail && detail.notes.length > 0 && (
        <section className="space-y-2">
          <h4 className="font-display text-sm">🗣️ 본부 회의록</h4>
          {detail.notes.map((n) => (
            <Note key={n.id} note={n} teams={teams} />
          ))}
        </section>
      )}
    </div>
  );
}

function Parts({ issue, busy, act }: { issue: DivisionIssue; busy: boolean; act: (call: () => Promise<unknown>) => void }) {
  return (
    <section className="space-y-2">
      <h4 className="font-display text-sm">🧩 팀 몫</h4>
      {issue.split_summary && <p className="text-sm text-ink-soft">{issue.split_summary}</p>}
      <ol className="space-y-2">
        {issue.parts.map((p) => (
          <li key={p.index} className="rounded-2xl border-2 border-line bg-white p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold">{p.index + 1}. {p.team}</span>
              <span className="rounded-full bg-[#f0eef5] px-2 py-0.5 text-[11px]">{PART_LABEL[p.state]}</span>
              <span className="text-[11px] text-ink-soft">{afterLabel(p.after)}</span>
              <Link href={`/office/${p.office_id}`} className="ml-auto text-xs text-brand underline-offset-2 hover:underline">
                팀 사무실로 가기 →
              </Link>
            </div>
            <div className="mt-1">{p.title}</div>
            <PartHint part={p} />
            {(p.state === "blocked" || p.state === "waiting") && issue.status === "running" && (
              <div className="mt-2 flex flex-wrap gap-2">
                {p.state === "blocked" && (
                  <button className="btn btn-primary !py-1 text-xs" disabled={busy} onClick={() => act(() => divisionsApi.decide(issue.id, p.index, true))}>
                    ▶ 그래도 시작
                  </button>
                )}
                <button className="btn btn-ghost !py-1 text-xs" disabled={busy} onClick={() => act(() => divisionsApi.decide(issue.id, p.index, false))}>
                  ⏭️ 건너뛰기
                </button>
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function PartHint({ part }: { part: Part }) {
  if (part.state === "blocked")
    return <p className="mt-1 text-xs text-[#b58300]">앞 팀 몫이 완료되지 않고 끝났어요. 그래도 시작할지, 건너뛸지 골라 주세요.</p>;
  if (part.state === "started" && part.issue_status === "review")
    return <p className="mt-1 text-xs text-[#d1572b]">팀장 보고가 나왔어요. 팀 사무실의 📌 이슈에서 ✅ 완료하면 다음 팀이 시작해요.</p>;
  if (part.state === "started" && part.issue_status === "planned")
    return <p className="mt-1 text-xs text-[#d1572b]">팀 업무 계획이 확인을 기다려요(팀 사무실의 📌 이슈).</p>;
  if (partStuck(part)) return <p className="mt-1 text-xs text-[#b23b3b]">팀 이슈가 멈췄어요. 팀 사무실에서 다시 회의하거나 닫아 주세요.</p>;
  if (part.state === "started" && part.issue_status === "open")
    return <p className="mt-1 text-xs text-ink-soft">팀에 👑 팀장이 없어 회의를 못 열었어요. 팀장을 정한 뒤 📋 이슈 처리를 눌러 주세요.</p>;
  return null;
}

const NOTE_KIND: Record<DivisionNote["kind"], string> = { open: "개회", opinion: "", close: "나누기 안" };

function Note({ note, teams }: { note: DivisionNote; teams: TeamInfo[] }) {
  const team = teams.find((t) => t.id === note.office_id);
  const who = team?.employees.find((e) => e.id === note.speaker_id);
  const tag = NOTE_KIND[note.kind];
  return (
    <div className="rounded-2xl rounded-tl-sm border-2 border-line bg-white px-3 py-2">
      <div className="text-[11px] text-ink-soft">
        <span className="font-display text-ink">{note.kind === "opinion" ? "👑" : "👑👑"} {who?.name ?? "팀장"}</span>
        <span> · {team?.name ?? "(닫힌 팀)"}</span>
        {tag && <span> · {tag}</span>}
      </div>
      <p className="whitespace-pre-wrap break-words text-sm">{note.text}</p>
    </div>
  );
}
