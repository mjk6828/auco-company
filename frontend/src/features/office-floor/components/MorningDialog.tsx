"use client";

import { useState } from "react";
import { Avatar, type Employee } from "@/features/staff";
import { workApi, type MorningResult } from "@/features/work";
import { Modal } from "@/shared/ui";
import { previewMorning } from "../model/morning";

/** "☀️ 모두 출근": confirm who will start their default work (each run uses claude), then show what happened. */
export function MorningDialog({
  officeId,
  employees,
  onClose,
  onStarted,
}: {
  officeId: number;
  employees: Employee[];
  onClose: () => void;
  onStarted: (result: MorningResult) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MorningResult | null>(null);
  const { ready, waiting } = previewMorning(employees);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const r = await workApi.startOfficeRoutines(officeId);
      setResult(r);
      onStarted(r);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (result)
    return (
      <Modal title="☀️ 출근 완료" onClose={onClose}>
        <p className="text-sm">
          {result.started.length > 0 ? `${result.started.length}명이 기본 업무를 시작했어요!` : "기본 업무를 시작한 직원이 없어요."}
        </p>
        {result.skipped.length > 0 && (
          <ul className="mt-3 space-y-1 rounded-2xl bg-cream p-3 text-sm">
            {result.skipped.map((s) => (
              <li key={s.employee_id}>
                <span className="font-display">{s.name}</span> <span className="text-ink-soft">— {s.reason}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex justify-end">
          <button type="button" className="btn btn-primary" onClick={onClose}>좋아요</button>
        </div>
      </Modal>
    );

  return (
    <Modal title="☀️ 모두 출근" onClose={onClose}>
      {ready.length > 0 ? (
        <>
          <p className="text-sm">쉬고 있는 직원 {ready.length}명이 각자 기본 업무를 시작해요.</p>
          <ul className="mt-3 space-y-2">
            {ready.map((e) => (
              <li key={e.id} className="flex items-start gap-2 rounded-2xl border-2 border-line bg-white p-2">
                <Avatar {...e} size={28} />
                <div className="min-w-0 flex-1">
                  <div className="font-display text-sm">{e.name}</div>
                  <p className="line-clamp-1 text-xs text-ink-soft" title={e.routine}>🔁 {e.routine}</p>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-ink-soft">지금 기본 업무를 시작할 수 있는 직원이 없어요.</p>
      )}
      {waiting.length > 0 && (
        <p className="mt-3 text-xs text-ink-soft">
          이번엔 빠져요: {waiting.map((w) => `${w.employee.name}(${w.reason})`).join(", ")}
        </p>
      )}
      <p className="mt-3 rounded-xl bg-[#fff8ea] px-3 py-2 text-xs text-[#9a6b12]">
        💡 직원마다 claude가 따로 실행돼서 각자 사용량이 들어요.
      </p>
      {error && <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={onClose}>취소</button>
        <button type="button" className="btn btn-primary" onClick={start} disabled={busy || ready.length === 0}>
          {busy ? "출근하는 중…" : `☀️ ${ready.length}명 출근!`}
        </button>
      </div>
    </Modal>
  );
}
