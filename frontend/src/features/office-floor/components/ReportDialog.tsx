"use client";

import { useState } from "react";
import { Avatar, type Employee } from "@/features/staff";
import { kindTag, reportTime, useReports } from "@/features/work";
import { Modal } from "@/shared/ui";

/**
 * 📥 보고함: everyone's finished work, newest first. A report is agent output: shown as plain text only.
 * "📒 업무 일지에서 보기" opens the employee's drawer on that task (not for someone who has left).
 */
export function ReportDialog({
  officeId,
  employees,
  onClose,
  onOpenTask,
}: {
  officeId: number;
  employees: Employee[];
  onClose: () => void;
  onOpenTask: (employeeId: number, taskId: number) => void;
}) {
  const { reports, error } = useReports(officeId);
  const [openId, setOpenId] = useState<number | null>(null);
  const byId = new Map(employees.map((e) => [e.id, e]));

  return (
    <Modal title="📥 보고함" onClose={onClose} width={600}>
      <p className="text-xs text-ink-soft">직원들이 끝낸 일의 보고예요. 최근 30개까지 보여요.</p>
      {error && <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
      {reports === null && !error && <p className="mt-3 text-sm text-ink-soft">보고함 여는 중… 📂</p>}
      {reports?.length === 0 && <p className="mt-3 text-sm text-ink-soft">아직 들어온 보고가 없어요. 직원이 일을 마치면 여기에 쌓여요.</p>}
      <ul className="mt-3 max-h-[60vh] space-y-2 overflow-y-auto pr-1">
        {reports?.map((t) => {
          const who = byId.get(t.employee_id);
          const tag = kindTag(t.kind, t.relay_step);
          const open = openId === t.id;
          const failed = t.status === "failed";
          return (
            <li key={t.id} className={`rounded-2xl border-2 bg-white ${open ? "border-brand" : "border-line"}`}>
              <button
                type="button"
                className="flex w-full items-start gap-2 p-2 text-left"
                onClick={() => setOpenId(open ? null : t.id)}
                aria-expanded={open}
              >
                {who ? <Avatar {...who} size={28} /> : <span className="w-7 text-center text-xl">👤</span>}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-display text-sm">{who?.name ?? "나간 직원"}</span>
                    <span className={`rounded-full px-2 py-0.5 font-bold ${failed ? "bg-[#ffeaea] text-[#d14b4b]" : "bg-[#e5f7ec] text-[#2f9461]"}`}>
                      {failed ? "😵 실패" : "✅ 완료"}
                    </span>
                    {tag && (
                      <span className="rounded-full bg-[#fff1d6] px-2 py-0.5 font-bold text-[#b7791f]" title={tag.title}>
                        {tag.label}
                      </span>
                    )}
                    <span className="ml-auto text-ink-soft">{reportTime(t.finished_at ?? t.created_at)}</span>
                  </div>
                  <p className={`mt-0.5 text-sm ${open ? "" : "line-clamp-1"}`}>{t.prompt}</p>
                  {!open && t.result && <p className="mt-0.5 line-clamp-2 text-xs text-ink-soft">{t.result}</p>}
                </div>
              </button>
              {open && (
                <div className="border-t-2 border-dashed border-line px-3 pb-3 pt-2">
                  <pre className="max-h-[40vh] overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-cream p-2 font-sans text-[13px]">
                    {t.result || (failed ? "실패 이유가 남지 않았어요." : "보고 내용이 비어 있어요.")}
                  </pre>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-ink-soft">
                    <span>{t.cost_usd != null ? `💰 $${t.cost_usd.toFixed(4)}` : ""}</span>
                    {who ? (
                      <button type="button" className="btn btn-ghost !px-2 !py-0.5 !text-xs" onClick={() => onOpenTask(who.id, t.id)}>
                        📒 업무 일지에서 보기
                      </button>
                    ) : (
                      <span>나간 직원이라 업무 일지는 볼 수 없어요</span>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
