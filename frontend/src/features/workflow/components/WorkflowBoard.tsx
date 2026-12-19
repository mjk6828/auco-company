"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Avatar, type Employee } from "@/features/staff";
import { workflowApi } from "../api";
import { useSchedules } from "../hooks/useSchedules";
import { draftOf, problems } from "../model/graph";
import { RUN_STATUS, isRunning, needsOwner, progressOf } from "../model/run";
import { daysLabel, missingBlanks, nextOf, schedulesOf, whenLabel } from "../model/schedule";
import type { Schedule, Workflow, WorkflowRun } from "../types";
import { RunDialog } from "./RunDialog";

const MAX_FACES = 4;
const MAX_ASKING = 5;

/** 🧩 The office's workflows (side panel, from the map's whiteboard): run one now, see the next ⏰ time and how the
 * last run went. Drawing and schedules open the wide screen at `screen`. */
export function WorkflowBoard({
  officeId,
  employees,
  workflows,
  loaded,
  error,
  runs,
  screen,
  onRunChanged,
  onClose,
}: {
  officeId: number;
  employees: Employee[];
  /** The office's saved workflows (`useWorkflows`, shared with the map's whiteboard). */
  workflows: Workflow[];
  loaded: boolean;
  error: string | null;
  /** The office's recent runs, newest first (shared with the header's badge). */
  runs: WorkflowRun[];
  /** The wide screen's path, e.g. /office/3/workflows. */
  screen: string;
  onRunChanged: (run: WorkflowRun) => void;
  onClose: () => void;
}) {
  const { schedules, error: scheduleError } = useSchedules(officeId);
  const [started, setStarted] = useState<WorkflowRun | null>(null);
  const asking = runs.filter(needsOwner).slice(0, MAX_ASKING);
  const flowing = runs.filter(isRunning);

  return (
    <aside className="drawer-in card flex h-full flex-col overflow-hidden">
      <div className="relative flex items-center gap-2 bg-gradient-to-b from-[#eef6ff] to-white p-4">
        <span className="text-2xl" aria-hidden>🧩</span>
        <h2 className="font-display text-xl">워크플로우</h2>
        <Link href={screen} className="ml-auto mr-8 text-sm text-ink-soft underline">
          넓은 화면에서 그리기 →
        </Link>
        <button className="absolute right-3 top-2 text-2xl text-ink-soft hover:text-ink" onClick={onClose} aria-label="닫기">
          ×
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto border-t-2 border-line p-4">
        {error && <p className="text-sm text-[#d14b4b]">{error}</p>}
        {scheduleError && <p className="text-sm text-[#d14b4b]">⏰ 예약을 불러오지 못했어요: {scheduleError}</p>}
        {started && (
          <p className="rounded-2xl bg-[#e3f1ff] px-3 py-2 text-sm" role="status">
            ▶ ‘{started.title}’을(를) 실행했어요.{" "}
            <Link href={`${screen}?run=${started.id}`} className="underline">
              실행 보기
            </Link>
          </p>
        )}
        {flowing.length > 0 && (
          <section className="space-y-1 pb-1" aria-label="지금 도는 실행">
            <h3 className="font-display text-sm text-[#2f7fc1]">🏃 지금 도는 실행 {flowing.length}</h3>
            {flowing.map((r) => (
              <FlowingRun key={r.id} run={r} employees={employees} href={`${screen}?run=${r.id}`} />
            ))}
          </section>
        )}
        {loaded && workflows.length === 0 && (
          <div className="rounded-2xl bg-cream p-4 text-center text-sm text-ink-soft">
            <p className="text-3xl">🧩</p>
            <p className="mt-1">아직 워크플로우가 없어요.</p>
            <Link href={screen} className="btn btn-primary mt-3 inline-block">
              ＋ 새로 그리기
            </Link>
          </div>
        )}
        {workflows.map((w) => (
          <WorkflowCard
            key={w.id}
            workflow={w}
            employees={employees}
            last={runs.find((r) => r.workflow_id === w.id) ?? null}
            schedules={schedulesOf(schedules, w.id)}
            screen={screen}
            onStarted={(r) => {
              onRunChanged(r);
              setStarted(r);
            }}
          />
        ))}

        {asking.length > 0 && (
          <section className="space-y-1 pt-2">
            <h3 className="font-display text-sm text-ink-soft">확인이 필요한 실행</h3>
            {asking.map((r) => (
              <Link
                key={r.id}
                href={`${screen}?run=${r.id}`}
                className="flex items-center gap-2 rounded-2xl bg-white px-3 py-2 text-sm shadow-sm hover:bg-[#fff4ea]"
              >
                <span className="min-w-0 flex-1 truncate">{r.title}</span>
                <span className={`rounded-full px-2 text-[11px] ${RUN_STATUS[r.status].cls}`}>{RUN_STATUS[r.status].label}</span>
              </Link>
            ))}
          </section>
        )}
      </div>
    </aside>
  );
}

/** One 🏃 run in "지금 도는 실행": how far it got, who is working on it now, when it started. */
function FlowingRun({ run: r, employees, href }: { run: WorkflowRun; employees: Employee[]; href: string }) {
  const p = progressOf(r);
  const faces = p.working
    .map((id) => employees.find((e) => e.id === id))
    .filter((e): e is Employee => e !== undefined);
  return (
    <Link
      href={href}
      className="flex items-center gap-2 rounded-2xl border-2 border-[#cfe5fb] bg-[#f3f9ff] px-3 py-2 text-sm hover:bg-[#e3f1ff]"
      title="실행 보기"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-display">
          {r.schedule_id !== null && "⏰ "}
          {r.title}
        </span>
        <span className="block text-[11px] text-ink-soft">
          {whenLabel(r.created_at)} 시작 · 노드 {p.done}/{p.total} 끝
          {p.waiting > 0 && ` · ✋ ${p.waiting}곳 확인 기다림`}
        </span>
      </span>
      {faces.length > 0 && <span className="sr-only">일하는 중: {faces.map((e) => e.name).join(", ")}</span>}
      <span className="flex -space-x-2" aria-hidden>
        {faces.slice(0, MAX_FACES).map((e) => (
          <span key={e.id} className="rounded-full bg-white ring-2 ring-[#f3f9ff]" title={`${e.name} 일하는 중`}>
            <Avatar {...e} size={22} typing />
          </span>
        ))}
        {faces.length > MAX_FACES && (
          <span className="flex h-6 items-center rounded-full bg-white px-1.5 text-[10px] text-ink-soft">외 {faces.length - MAX_FACES}</span>
        )}
      </span>
    </Link>
  );
}

function WorkflowCard({
  workflow: w,
  employees,
  last,
  schedules,
  screen,
  onStarted,
}: {
  workflow: Workflow;
  employees: Employee[];
  last: WorkflowRun | null;
  schedules: Schedule[];
  screen: string;
  onStarted: (r: WorkflowRun) => void;
}) {
  const [filling, setFilling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const cannot = problems(draftOf(w), employees.map((e) => e.id)).run[0] ?? null;
  const faces = [...new Set(w.nodes.map((n) => n.employee_id))]
    .map((id) => employees.find((e) => e.id === id))
    .filter((e): e is Employee => e !== undefined);
  const next = nextOf(schedules);
  // the latest time one of its schedules came round without a run: missed or skipped, and why
  const quiet = schedules
    .filter((s) => s.last_at && s.last_run_id === null && s.last_note)
    .sort((a, b) => Date.parse(b.last_at!) - Date.parse(a.last_at!))[0];
  const short = schedules.find((s) => s.enabled && missingBlanks(s, w.blanks).length > 0);

  async function start(inputs: Record<string, string>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const run = await workflowApi.start(w.id, inputs);
      setFilling(false);
      onStarted(run);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-2xl border-2 border-line bg-white p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-display">🧩 {w.title}</p>
          <p className="text-[11px] text-ink-soft">
            노드 {w.nodes.length}개{w.blanks.length > 0 && ` · 빈칸 ${w.blanks.join(", ")}`}
          </p>
        </div>
        <div className="flex -space-x-2" aria-label={faces.map((e) => e.name).join(", ")}>
          {faces.slice(0, MAX_FACES).map((e) => (
            <span key={e.id} className="rounded-full bg-[#fff8ef] ring-2 ring-white" title={e.name}>
              <Avatar {...e} size={22} />
            </span>
          ))}
          {faces.length > MAX_FACES && (
            <span className="flex h-6 items-center rounded-full bg-cream px-1.5 text-[10px] text-ink-soft ring-2 ring-white">
              외 {faces.length - MAX_FACES}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {last ? (
          <Link href={`${screen}?run=${last.id}`} className={`rounded-full px-2 py-0.5 ${RUN_STATUS[last.status].cls}`} title="최근 실행 보기">
            {RUN_STATUS[last.status].label}
            {last.schedule_id !== null && " ⏰"}
          </Link>
        ) : (
          <span className="rounded-full bg-cream px-2 py-0.5 text-ink-soft" title="최근 실행 20개 안에 없어요">최근 실행 없음</span>
        )}
        <span className="text-ink-soft">
          ⏰{" "}
          {next
            ? `${daysLabel(next.days)} ${next.at} · 다음 ${whenLabel(next.next_at!)}`
            : schedules.length
              ? "예약 꺼 둠"
              : "예약 없음"}
        </span>
      </div>
      {quiet && (
        <p className="text-[11px] text-ink-soft">
          {whenLabel(quiet.last_at!)}: {quiet.last_note}
        </p>
      )}
      {short && <p className="text-[11px] text-[#c24a4a]">예약에 빈칸 값이 모자라요. ⏰ 예약에서 채워 주세요.</p>}

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          className="btn btn-primary !py-1 text-sm"
          disabled={busy || cannot !== null}
          title={cannot ?? (w.blanks.length ? "빈칸을 채우고 실행해요" : "지금 실행해요")}
          onClick={() => (w.blanks.length ? setFilling(true) : start({}).catch((e: Error) => setError(e.message)))}
        >
          ▶ 실행
        </button>
        <Link href={`${screen}?w=${w.id}`} className="btn btn-ghost !py-1 text-sm">
          ✏️ 고치기
        </Link>
        <Link href={`${screen}?w=${w.id}&schedule=1`} className="btn btn-ghost !py-1 text-sm">
          ⏰ 예약
        </Link>
      </div>
      {cannot && <p className="text-[11px] text-ink-soft">{cannot}</p>}
      {error && <p className="text-sm text-[#d14b4b]">{error}</p>}

      {filling && <RunDialog title={w.title} blanks={w.blanks} onRun={start} onClose={() => setFilling(false)} />}
    </div>
  );
}
