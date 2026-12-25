"use client";

import { useRecipeUsage } from "@/features/usage";
import Link from "next/link";
import { useState } from "react";
import { Avatar, type Employee } from "@/features/staff";
import { useSchedules } from "../hooks/useSchedules";
import { lastRunOf } from "../model/recipe";
import { isRunning, needsOwner, progressOf, statusLook } from "../model/run";
import { schedulesOf, whenLabel } from "../model/schedule";
import type { Workflow, WorkflowRun } from "../types";
import { RecipeCard } from "./RecipeCard";

const MAX_FACES = 4;
const MAX_ASKING = 5;

/** 📋 The office's recipes (side panel, from the map's whiteboard): run one now, see the next ⏰ time and how the
 * last run went. Editing and schedules open the wide screen at `screen`. */
export function WorkflowBoard({
  officeId,
  employees,
  workflows,
  loaded,
  error,
  runs,
  screen,
  onRunChanged,
  onWorkflowSaved,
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
  /** A recipe changed from a card (🤖 켜기). */
  onWorkflowSaved?: (w: Workflow) => void;
  onClose: () => void;
}) {
  const { schedules, error: scheduleError } = useSchedules(officeId);
  const recipeUsage = useRecipeUsage(officeId); // 💰 each card's mean
  const [started, setStarted] = useState<WorkflowRun | null>(null);
  const asking = runs.filter(needsOwner).slice(0, MAX_ASKING);
  const flowing = runs.filter(isRunning);

  return (
    <aside className="drawer-in card flex h-full flex-col overflow-hidden">
      <div className="relative flex items-center gap-2 bg-gradient-to-b from-[#eef6ff] to-white p-4">
        <span className="text-2xl" aria-hidden>📋</span>
        <h2 className="font-display text-xl">레시피</h2>
        <Link href={screen} className="ml-auto mr-8 text-sm text-ink-soft underline">
          넓은 화면에서 보기 →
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
            ▶ ‘{started.title}’을(를) 돌리기 시작했어요.{" "}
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
            <p className="text-3xl">📋</p>
            <p className="mt-1">아직 레시피가 없어요.</p>
            <Link href={screen} className="btn btn-primary mt-3 inline-block">
              ＋ 새 레시피
            </Link>
          </div>
        )}
        {workflows.map((w) => (
          <RecipeCard
            key={w.id}
            workflow={w}
            employees={employees}
            last={lastRunOf(runs, w)}
            schedules={schedulesOf(schedules, w.id)}
            usage={recipeUsage.get(w.id)}
            edit={`${screen}?w=${w.id}`}
            schedule={`${screen}?w=${w.id}&schedule=1`}
            openRun={(id) => `${screen}?run=${id}`}
            onSaved={onWorkflowSaved}
            onStarted={(r) => {
              onRunChanged(r);
              setStarted(r);
            }}
          />
        ))}

        <Link href={`${screen}?results=1`} className="btn btn-ghost block text-center">
          🎁 결과물 보관함
        </Link>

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
                <span className={`rounded-full px-2 text-[11px] ${statusLook(r).cls}`}>{statusLook(r).label}</span>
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
          {whenLabel(r.created_at)} 시작 · {p.done}/{p.total}단계 끝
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
