"use client";

import { useState } from "react";
import { Avatar, MODELS, PERMISSIONS, staffApi, type Employee } from "@/features/staff";
import { type Approval, ApprovalCard, TaskCard, activeRoutine, useEmployeeTasks, workApi } from "@/features/work";

/** Side drawer for one employee: open questions first, then profile, work order form, work log. Keyed by employee id and focus task. */
export function EmployeePanel({
  employee,
  workdir,
  approvals,
  onDecided,
  onClose,
  onEdit,
  focusTaskId = null,
}: {
  employee: Employee;
  /** The office folder (for "outside the folder" hints on approval requests). */
  workdir: string;
  /** This employee's open approval requests (usually at most one). */
  approvals: Approval[];
  onDecided: (approvalId: number) => void;
  onClose: () => void;
  onEdit: () => void;
  /** Opened from the 📥 보고함: open this task in the work log first. */
  focusTaskId?: number | null;
}) {
  const { tasks, openId, setOpenId, liveEvents } = useEmployeeTasks(employee.id, focusTaskId);
  const [prompt, setPrompt] = useState("");
  const [fresh, setFresh] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmFire, setConfirmFire] = useState(false);
  const [routineError, setRoutineError] = useState<string | null>(null);
  // 🔑 allowed, but not remembered on the step (the server's why): kept here, as the card itself goes with the live
  // update that closes its request
  const [stepNotes, setStepNotes] = useState<{ id: number; note: string }[]>([]);

  function decided(id: number, note?: string) {
    if (note) setStepNotes((list) => [...list.filter((n) => n.id !== id), { id, note }]);
    onDecided(id);
  }

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!prompt.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const t = await workApi.assign(employee.id, prompt, fresh);
      setPrompt("");
      setFresh(false);
      setOpenId(t.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runRoutine() {
    setBusy(true);
    setRoutineError(null);
    try {
      const t = await workApi.runRoutine(employee.id);
      setOpenId(t.id);
    } catch (err) {
      setRoutineError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleLead() {
    setError(null);
    try {
      await staffApi.lead(employee.id, !employee.is_lead); // the roster updates from the live message
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function fire() {
    try {
      await staffApi.fire(employee.id);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setConfirmFire(false);
    }
  }

  const statusText = { idle: "🌿 쉬는 중", working: "⌨️ 일하는 중", error: "😵 문제가 생겼어요" }[employee.status];
  const model = MODELS.find((m) => m.value === employee.model)?.label ?? employee.model;
  const perm = PERMISSIONS.find((p) => p.value === employee.permission_mode)?.label ?? employee.permission_mode;
  const routine = activeRoutine(tasks);
  const routineLabel = !routine ? "▶ 실행" : routine.status === "running" ? "🔁 하는 중" : "🔁 대기 중";
  const routineHint = routine
    ? "이미 기본 업무가 대기 중이거나 진행 중이에요"
    : employee.status === "working"
      ? "지금 일이 끝나면 기본 업무를 시작해요"
      : "기본 업무를 시작해요";

  return (
    <aside className="drawer-in card flex h-full flex-col overflow-hidden">
      {/* profile */}
      <div className="relative flex items-center gap-3 bg-gradient-to-b from-[#fff4e4] to-white p-4">
        <div className="rounded-2xl bg-white/70 p-1">
          <Avatar {...employee} size={56} sad={employee.status === "error"} typing={employee.status === "working"} crown={employee.is_lead} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-display text-xl">{employee.name}</div>
          <div className="text-sm text-ink-soft">{employee.role_emoji} {employee.role} · {statusText}</div>
          <div className="mt-1 flex flex-wrap gap-1 text-[11px]">
            <span className="rounded-full bg-[#f0eef5] px-2 py-0.5">🧠 {model}</span>
            <span className="rounded-full bg-[#f0eef5] px-2 py-0.5">🔑 {perm}</span>
            <button
              type="button"
              className={`rounded-full px-2 py-0.5 ${employee.is_lead ? "bg-[#fff1c2] font-bold text-[#a07400]" : "bg-[#f0eef5] hover:bg-[#fff1c2]"}`}
              onClick={toggleLead}
              aria-pressed={employee.is_lead}
              title={employee.is_lead ? "누르면 팀장을 내려놓아요" : "이슈를 맡아 회의를 여는 팀장으로 정해요 (사무실에 한 명)"}
            >
              {employee.is_lead ? "👑 팀장" : "👑 팀장 맡기기"}
            </button>
          </div>
        </div>
        <button className="absolute right-3 top-2 text-2xl text-ink-soft hover:text-ink" onClick={onClose} aria-label="닫기">×</button>
      </div>

      {/* questions waiting for the owner come first */}
      {(approvals.length > 0 || stepNotes.length > 0) && (
        <div className="space-y-2 border-t-2 border-line px-4 pt-3">
          {stepNotes.map((n) => (
            <div key={n.id} role="status" className="flex items-start gap-2 rounded-2xl bg-[#fffaf0] px-3 py-2 text-sm">
              <p className="min-w-0 flex-1">✅ 이번엔 허용했어요. {n.note}</p>
              <button
                type="button"
                className="btn btn-ghost !px-2 !py-0.5 text-xs"
                onClick={() => setStepNotes((list) => list.filter((x) => x.id !== n.id))}
              >
                확인
              </button>
            </div>
          ))}
          {approvals.map((a) => (
            <ApprovalCard key={a.id} approval={a} name={employee.name} workdir={workdir} onDecided={decided} />
          ))}
        </div>
      )}

      {/* default work */}
      <div className="border-t-2 border-line px-4 pt-3">
        {employee.routine ? (
          <div className="flex items-start gap-2 rounded-2xl bg-[#fff8ea] p-2.5">
            <div className="min-w-0 flex-1">
              <div className="font-display text-sm">🔁 기본 업무</div>
              <p className="line-clamp-2 text-xs text-ink-soft" title={employee.routine}>{employee.routine}</p>
            </div>
            <button
              type="button"
              className="btn btn-primary shrink-0 !px-3 !py-1.5 !text-sm"
              onClick={runRoutine}
              disabled={busy || !!routine}
              title={routineHint}
              aria-label={routine ? `기본 업무 ${routine.status === "running" ? "진행 중" : "대기 중"}` : "기본 업무 실행"}
            >
              {routineLabel}
            </button>
          </div>
        ) : (
          <button type="button" onClick={onEdit} className="w-full rounded-2xl border-2 border-dashed border-line p-2.5 text-left text-xs text-ink-soft hover:border-brand">
            🔁 기본 업무가 아직 없어요. <span className="underline">✏️ 정보 수정</span>에서 적어 두면 ▶ 한 번으로 시킬 수 있어요.
          </button>
        )}
        {routineError && <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{routineError}</p>}
      </div>

      {/* order form */}
      <form onSubmit={submit} className="border-b-2 border-line p-4">
        <label className="label" htmlFor="order">📮 업무 지시</label>
        <textarea
          id="order"
          className="input min-h-20 text-sm"
          placeholder={`${employee.name}에게 맡길 일을 적어주세요. (⌘+Enter로 보내기)`}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
          }}
        />
        <div className="mt-2 flex items-center justify-between">
          <label className="flex items-center gap-1.5 text-xs text-ink-soft" title="이전 업무의 대화 맥락을 잊고 새로 시작해요">
            <input type="checkbox" checked={fresh} onChange={(e) => setFresh(e.target.checked)} />
            새 대화로 시작
          </label>
          <button className="btn btn-primary !py-1.5" disabled={busy || !prompt.trim()}>
            {employee.status === "working" ? "대기열에 추가" : "지시하기"}
          </button>
        </div>
        {error && <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
      </form>

      {/* history */}
      <div className="flex-1 space-y-2 overflow-y-auto bg-cream p-4">
        <div className="font-display text-sm text-ink-soft">📒 업무 일지</div>
        {tasks.length === 0 && <p className="text-sm text-ink-soft">아직 맡긴 일이 없어요.</p>}
        {tasks.map((t) => (
          <TaskCard key={t.id} task={t} open={openId === t.id} onToggle={() => setOpenId(openId === t.id ? null : t.id)} liveEvents={liveEvents[t.id] ?? []} />
        ))}
      </div>

      {/* footer */}
      <div className="flex gap-2 border-t-2 border-line p-3">
        <button className="btn btn-ghost flex-1 !text-sm" onClick={onEdit}>✏️ 정보 수정</button>
        {confirmFire ? (
          <button className="btn btn-danger flex-1 !text-sm" onClick={fire}>정말 내보낼까요?</button>
        ) : (
          <button className="btn btn-ghost flex-1 !text-sm" onClick={() => setConfirmFire(true)}>👋 내보내기</button>
        )}
      </div>
    </aside>
  );
}
