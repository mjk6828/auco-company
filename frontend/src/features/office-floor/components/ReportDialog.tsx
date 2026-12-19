"use client";

import { useState } from "react";
import { Avatar, type Employee } from "@/features/staff";
import { ownerTodos, reportSource, reportTime, reportTitle, useReports } from "@/features/work";
import { Modal } from "@/shared/ui";

/**
 * 📥 보고함: the lead's final reports (an issue's or a workflow run's end), newest first. A report is agent output:
 * shown as plain text only. "📒 업무 일지에서 보기" opens the writer's drawer on that task (not after they left).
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
      <p className="text-xs text-ink-soft">이슈나 이어 달리기가 끝나면 👑 팀장이 쓴 최종 보고예요. 최근 30개까지 보여요.</p>
      {error && <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
      {reports === null && !error && <p className="mt-3 text-sm text-ink-soft">보고함 여는 중… 📂</p>}
      {reports?.length === 0 && <p className="mt-3 text-sm text-ink-soft">아직 들어온 보고가 없어요. 이슈나 이어 달리기가 끝나면 팀장이 최종 보고를 넣어요.</p>}
      <ul className="mt-3 max-h-[60vh] space-y-2 overflow-y-auto pr-1">
        {reports?.map((t) => {
          const who = byId.get(t.employee_id);
          const open = openId === t.id;
          const failed = t.status === "failed";
          const title = reportTitle(t);
          const todos = ownerTodos(t.result);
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
                    <span className="rounded-full bg-[#fff1d6] px-2 py-0.5 font-bold text-[#b7791f]">{reportSource(t)}</span>
                    {failed && <span className="rounded-full bg-[#ffeaea] px-2 py-0.5 font-bold text-[#d14b4b]">😵 보고 실패</span>}
                    {todos > 0 && <span className="rounded-full bg-[#e3f1ff] px-2 py-0.5 font-bold text-[#2f7fc1]">🙋 할 일 {todos}건</span>}
                    <span className="ml-auto text-ink-soft">{reportTime(t.finished_at ?? t.created_at)}</span>
                  </div>
                  <p className={`mt-0.5 font-display text-sm ${open ? "" : "line-clamp-1"}`}>
                    {title ?? (failed ? "보고를 쓰지 못했어요" : "보고 내용이 비어 있어요")}
                  </p>
                  <p className="text-xs text-ink-soft">✍️ {who?.name ?? "나간 직원"}</p>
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
