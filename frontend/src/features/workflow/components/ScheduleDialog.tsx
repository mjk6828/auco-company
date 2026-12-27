"use client";

import { money, tokens, useRecipeUsage, weekEstimate } from "@/features/usage";
import { useRef, useState } from "react";
import { Modal } from "@/shared/ui";
import { workflowApi } from "../api";
import { MAX_BLANK_VALUE, own } from "../model/graph";
import { guideOf } from "../model/recipe";
import {
  DAY_NAMES,
  MAX_SCHEDULES,
  PRESETS,
  STEP_MINUTES,
  draftOfSchedule,
  emptySchedule,
  missingBlanks,
  scheduleProblem,
  toggleDay,
  whenLabel,
} from "../model/schedule";
import type { FieldGuide, Schedule, ScheduleDraft, Workflow } from "../types";
import { ReadinessBox } from "./ReadinessBox";

/** ⏰ 예약: a workflow's weekday-and-time schedules (the saved picture runs, with the values kept here). */
export function ScheduleDialog({
  workflow,
  schedules,
  unsaved,
  onSaved,
  onRemoved,
  onOpenRun,
  onClose,
  onWorkflowSaved,
}: {
  workflow: Workflow;
  /** This workflow's, oldest first. */
  schedules: Schedule[];
  /** The canvas has changes not saved yet: schedules run the saved picture. */
  unsaved: boolean;
  onSaved: (s: Schedule) => void;
  onRemoved: (id: number) => void;
  onOpenRun?: (runId: number) => void;
  onClose: () => void;
  /** 🧪 🔑 늘 허용 고르기 saved the recipe with more step grants. */
  onWorkflowSaved?: (w: Workflow) => void;
}) {
  const [adding, setAdding] = useState(schedules.length === 0);
  const full = schedules.length >= MAX_SCHEDULES;

  return (
    <Modal title={`⏰ ${workflow.title} 예약`} onClose={onClose}>
      <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto">
        <p className="text-sm text-ink-soft">
          정한 요일·시각(이 컴퓨터 시간)에 <b>저장된 그림</b>으로 실행해요. 앱이 꺼져 있던 시각은 건너뛰어요.
        </p>
        <p className="rounded-2xl bg-[#fff3d6] px-3 py-2 text-xs">
          🙋 사람이 없을 때도 실행돼요. 직원이 승인을 물으면 2시간 안에 답이 없을 때 그 노드가 실패해요. 앞 실행이 아직 안
          끝났으면 그 시각은 건너뛰어요.
        </p>
        <ReadinessBox workflow={workflow} unsaved={unsaved} onSaved={onWorkflowSaved} />
        <WeekEstimate workflow={workflow} schedules={schedules} />
        {unsaved && (
          <p className="rounded-2xl bg-[#ffecec] px-3 py-2 text-xs text-[#c24a4a]">
            캔버스에 저장하지 않은 바뀐 곳이 있어요. 예약은 저장된 그림으로 실행돼요.
          </p>
        )}

        {schedules.map((s) => (
          <ScheduleCard
            key={s.id} // not the version: the ticker's updates must not throw away a form being filled in
            schedule={s}
            blanks={workflow.blanks}
            fields={workflow.fields}
            onSaved={onSaved}
            onRemoved={onRemoved}
            onOpenRun={onOpenRun}
          />
        ))}

        {adding ? (
          <ScheduleForm
            blanks={workflow.blanks}
            fields={workflow.fields}
            initial={emptySchedule(workflow.blanks)}
            submitLabel="⏰ 예약 추가"
            onSubmit={async (d) => {
              onSaved(await workflowApi.addSchedule(workflow.id, d));
              setAdding(false);
            }}
            onCancel={schedules.length ? () => setAdding(false) : undefined}
          />
        ) : (
          <button
            type="button"
            className="btn btn-ghost self-start"
            disabled={full}
            title={full ? `예약은 ${MAX_SCHEDULES}개까지예요.` : undefined}
            onClick={() => setAdding(true)}
          >
            ＋ 예약 추가
          </button>
        )}
      </div>
    </Modal>
  );
}

function ScheduleCard({
  schedule: s,
  blanks,
  fields,
  onSaved,
  onRemoved,
  onOpenRun,
}: {
  schedule: Schedule;
  blanks: string[];
  fields: Record<string, FieldGuide>;
  onSaved: (s: Schedule) => void;
  onRemoved: (id: number) => void;
  onOpenRun?: (runId: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const missing = missingBlanks(s, blanks);

  async function act(work: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const toggle = () =>
    act(async () => {
      if (!s.enabled && missing.length) throw new Error(`빈칸 '${missing[0]}'의 값을 먼저 채워 주세요.`);
      onSaved(await workflowApi.updateSchedule(s.id, s.version, { ...draftOfSchedule(s, blanks), enabled: !s.enabled }));
    });

  if (editing)
    return (
      <ScheduleForm
        blanks={blanks}
        fields={fields}
        initial={draftOfSchedule(s, blanks)}
        submitLabel="💾 저장"
        onSubmit={async (d) => {
          onSaved(await workflowApi.updateSchedule(s.id, s.version, d));
          setEditing(false);
        }}
        onCancel={() => setEditing(false)}
      />
    );

  return (
    <div className={`flex flex-col gap-1 rounded-2xl border-2 p-3 ${s.enabled ? "border-[#bfe6d4] bg-white" : "border-[#eee] bg-cream"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-lg">⏰ {s.label}</span>
        <label className="ml-auto flex cursor-pointer items-center gap-1 text-sm">
          <input type="checkbox" checked={s.enabled} disabled={busy} onChange={toggle} />
          {s.enabled ? "켜짐" : "꺼짐"}
        </label>
        <button type="button" className="btn btn-ghost !px-2 !py-1 text-sm" onClick={() => setEditing(true)}>
          ✏️
        </button>
        {deleting ? (
          <span className="flex items-center gap-1 text-sm">
            지울까요?
            <button type="button" className="btn btn-danger !py-1" disabled={busy} onClick={() => act(async () => { await workflowApi.removeSchedule(s.id); onRemoved(s.id); })}>
              지우기
            </button>
            <button type="button" className="btn btn-ghost !py-1" onClick={() => setDeleting(false)}>
              아니요
            </button>
          </span>
        ) : (
          <button type="button" className="btn btn-ghost !px-2 !py-1 text-sm" aria-label="예약 지우기" onClick={() => setDeleting(true)}>
            🗑️
          </button>
        )}
      </div>
      <p className="text-sm text-ink-soft">
        {s.enabled && s.next_at ? `다음: ${whenLabel(s.next_at)}` : "꺼 두었어요."}
      </p>
      {Object.keys(s.inputs).length > 0 && (
        <p className="truncate text-xs text-ink-soft">
          빈칸: {Object.entries(s.inputs).map(([k, v]) => `{${k}} = ${v}`).join(" · ")}
        </p>
      )}
      {missing.length > 0 && (
        <p className="text-xs text-[#c24a4a]">그림이 바뀌어 빈칸 {missing.map((b) => `{${b}}`).join(", ")}의 값이 없어요. ✏️로 채워 주세요.</p>
      )}
      {s.last_at && (
        <p className="text-xs text-ink-soft">
          지난번({whenLabel(s.last_at)}):{" "}
          {s.last_run_id !== null ? (
            onOpenRun ? (
              <button type="button" className="underline" onClick={() => onOpenRun(s.last_run_id!)}>
                실행 #{s.last_run_id}
              </button>
            ) : (
              `실행 #${s.last_run_id}`
            )
          ) : (
            (s.last_note ?? "—")
          )}
        </p>
      )}
      {error && <p className="text-sm text-[#d14b4b]">{error}</p>}
    </div>
  );
}

function ScheduleForm({
  blanks,
  fields,
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  blanks: string[];
  fields: Record<string, FieldGuide>;
  initial: ScheduleDraft;
  submitLabel: string;
  onSubmit: (d: ScheduleDraft) => Promise<void>;
  onCancel?: () => void;
}) {
  const [d, setD] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const problem = scheduleProblem(d, blanks);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current || problem) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(d);
    } catch (err) {
      setError((err as Error).message);
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-col gap-2 rounded-2xl border-2 border-dashed border-[#ffd59a] bg-white p-3" onSubmit={submit}>
      <div className="flex flex-wrap items-center gap-1">
        {DAY_NAMES.map((name, day) => (
          <button
            key={name}
            type="button"
            aria-pressed={d.days.includes(day)}
            className={`h-8 w-8 rounded-full text-sm ${d.days.includes(day) ? "bg-[#ff9a76] text-white" : "bg-cream text-ink-soft"}`}
            onClick={() => setD({ ...d, days: toggleDay(d.days, day) })}
          >
            {name}
          </button>
        ))}
        <span className="mx-1 text-ink-soft">·</span>
        {PRESETS.map((p) => (
          <button key={p.label} type="button" className="rounded-full bg-[#eef6ff] px-2 py-1 text-xs" onClick={() => setD({ ...d, days: p.days })}>
            {p.label}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-2 text-sm">
        시각
        <input
          type="time"
          className="input !w-auto"
          step={STEP_MINUTES * 60}
          value={d.at}
          onChange={(e) => setD({ ...d, at: e.target.value })}
        />
        <span className="text-xs text-ink-soft">{STEP_MINUTES}분 단위</span>
      </label>
      {blanks.map((b) => (
        <label key={b} className="flex flex-col gap-1">
          <span className="label">
            {`{${b}}`}
            {guideOf(fields, b).long && ` · 📄 예약에는 ${MAX_BLANK_VALUE.toLocaleString()}자까지만 넣을 수 있어요`}
          </span>
          <input
            className="input text-sm"
            // a pasted 긴 칸 text is refused with a message, never cut off silently
            maxLength={guideOf(fields, b).long ? undefined : MAX_BLANK_VALUE}
            value={own(d.inputs, b) ?? ""}
            onChange={(e) => setD({ ...d, inputs: { ...d.inputs, [b]: e.target.value } })}
          />
        </label>
      ))}
      {(error || problem) && <p className="text-sm text-[#d14b4b]">{error ?? problem}</p>}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            취소
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy || problem !== null}>
          {busy ? "저장하는 중…" : submitLabel}
        </button>
      </div>
    </form>
  );
}

/** 💰 "이대로면 한 주 약 $0.42": the recipe's recent mean × how often its turned-on schedules start it. */
function WeekEstimate({ workflow, schedules }: { workflow: Workflow; schedules: Schedule[] }) {
  const usage = useRecipeUsage(workflow.office_id).get(workflow.id);
  const week = usage ? weekEstimate(usage.avg_cost_usd, schedules) : null;
  if (!usage || week === null) return null;
  return (
    <p className="rounded-2xl bg-[#fff6e8] px-3 py-2 text-xs" title="API 요금 기준 어림값이에요. 구독은 따로 청구되지 않고, 구독의 사용 한도에 들어가요.">
      💰 이대로면 한 주 {money(week)} (한 번에 {money(usage.avg_cost_usd)} · 토큰 {tokens(usage.avg_tokens)}, 최근 {usage.runs}번 평균)
    </p>
  );
}
