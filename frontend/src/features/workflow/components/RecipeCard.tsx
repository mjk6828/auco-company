"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Avatar, type Employee } from "@/features/staff";
import { type RecipeUsage, pair } from "@/features/usage";
import { workflowApi } from "../api";
import { useReadiness } from "../hooks/useReadiness";
import { draftOf, problems } from "../model/graph";
import { ratingEmoji } from "../model/recipe";
import { statusLook } from "../model/run";
import { daysLabel, missingBlanks, nextOf, whenLabel } from "../model/schedule";
import type { Schedule, Workflow, WorkflowRun } from "../types";
import { RecipePublishing } from "./Publish";
import { autoPickOf } from "../model/runAlerts";
import { RunDialog } from "./RunDialog";
import { StartOther } from "./StartOther";

const MAX_FACES = 4;

/** Where a card's button goes: a page (href) or a change on this screen. */
export type CardAction = string | (() => void);

function Go({ to, className, title, children }: { to: CardAction; className: string; title?: string; children: React.ReactNode }) {
  return typeof to === "string" ? (
    <Link href={to} className={className} title={title}>
      {children}
    </Link>
  ) : (
    <button type="button" className={className} title={title} onClick={to}>
      {children}
    </button>
  );
}

/** 📋 One recipe as a card: what it does, how it last went, 📤 발행 (record, 🤖 suggestion), ▶ 돌리기, ⏰ 예약, ⋯ 고급. */
export function RecipeCard({
  workflow: w,
  employees,
  last,
  schedules,
  edit,
  schedule,
  openRun,
  onStarted,
  onSaved,
  usage,
}: {
  workflow: Workflow;
  employees: Employee[];
  /** Its latest run (null: none among the recent ones). */
  last: WorkflowRun | null;
  schedules: Schedule[];
  edit: CardAction;
  schedule: CardAction;
  openRun: (runId: number) => CardAction;
  onStarted: (r: WorkflowRun) => void;
  /** The recipe changed here (🤖 켜기): show it right away (the live message confirms it). */
  onSaved?: (w: Workflow) => void;
  /** 💰 its mean over the last finished runs (none: never finished, or nothing recorded). */
  usage?: RecipeUsage;
}) {
  const [filling, setFilling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  // 🧪 only for a recipe that runs with nobody watching (a ⏰ schedule on, or 🤖 자동 올리기): a board of recipes run by
  // hand does not ask the server once per card
  const unattended = schedules.some((s) => s.enabled) || w.publish_stage === "auto";
  const { readiness } = useReadiness(unattended ? w.id : null, w.version);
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

  const auto = autoPickOf(w.nodes);

  async function start(inputs: Record<string, string>, autoPick?: boolean) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const run = await workflowApi.start(w.id, inputs, autoPick);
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
          <p className="truncate font-display text-lg">📋 {w.title}</p>
          <p className="text-sm text-ink-soft">{w.about || `${w.nodes.length}단계로 흘러가요`}</p>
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
        <Go to={edit} className="rounded-xl px-2 py-0.5 text-lg leading-none text-ink-soft hover:bg-[#f0eef5]" title="고급: 순서 고치기">
          <span aria-hidden>⋯</span>
          <span className="sr-only">고급: 순서 고치기</span>
        </Go>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {last ? (
          <Go to={openRun(last.id)} className={`rounded-full px-2 py-0.5 ${statusLook(last).cls}`} title="마지막 실행 보기">
            마지막: {whenLabel(last.created_at)} · {statusLook(last).label}
            {last.schedule_id !== null && " ⏰"}
            {last.rating && ` ${ratingEmoji(last.rating)}`}
          </Go>
        ) : (
          <span className="rounded-full bg-cream px-2 py-0.5 text-ink-soft" title="최근 실행 20개 안에 없어요">
            아직 안 돌렸어요
          </span>
        )}
        {readiness?.status === "asks" && (
          <span
            className="rounded-full bg-[#fff3d6] px-2 py-0.5 text-[#b58300]"
            title="사람이 없을 때 돌리면 거기서 멈출 수 있어요. ⏰ 예약에서 늘 허용할 것을 고를 수 있어요"
          >
            🙋 지난 실행에서 물어봄
          </span>
        )}
        {usage && (
          <span className="text-ink-soft" title={`최근 ✅ 끝난 ${usage.runs}번의 평균 · API 요금 기준 어림값`}>
            💰 한 번에 {pair({ cost_usd: usage.avg_cost_usd, tokens: usage.avg_tokens })}
          </span>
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
      {short && <p className="text-[11px] text-[#c24a4a]">예약에 채울 칸 값이 모자라요. ⏰ 예약에서 채워 주세요.</p>}
      <RecipePublishing workflow={w} onSaved={onSaved} />

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          className="btn btn-primary flex-1 !py-1.5"
          disabled={busy || cannot !== null}
          title={cannot ?? (w.blanks.length ? "칸을 채우고 돌려요" : "지금 돌려요")}
          onClick={() => (w.blanks.length ? setFilling(true) : start({}).catch((e: Error) => setError(e.message)))}
        >
          ▶ 돌리기
        </button>
        {auto !== null && w.blanks.length === 0 && (
          <StartOther auto={auto} disabled={busy || cannot !== null} onStart={() => start({}, !auto).catch((e: Error) => setError(e.message))} />
        )}
        <Go to={schedule} className="btn btn-ghost !py-1.5 text-sm" title="정한 요일·시각에 자동으로 돌려요">
          ⏰ 예약
        </Go>
      </div>
      {cannot && <p className="text-[11px] text-ink-soft">{cannot}</p>}
      {error && <p className="text-sm text-[#d14b4b]">{error}</p>}

      {filling && (
        <RunDialog title={w.title} blanks={w.blanks} fields={w.fields} auto={auto} onRun={start} onClose={() => setFilling(false)} />
      )}
    </div>
  );
}
