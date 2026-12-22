"use client";

import { useState } from "react";
import { Avatar, type Employee } from "@/features/staff";
import { type Task, costLabel, ownerTodos, reportSource, reportTime, reportTitle, useReports } from "@/features/work";
import { Modal } from "@/shared/ui";

/**
 * 📥 보고함: the lead's final reports (an issue's or a workflow run's end), newest first. Picking one opens it big
 * (the whole window, larger text). A report is agent output: shown as plain text only.
 * "📒 업무 일지에서 보기" opens the writer's drawer on that task (not after they left).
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
  const open = reports?.find((t) => t.id === openId);

  return (
    <Modal title="📥 보고함" onClose={onClose} width={960}>
      {open ? (
        <Reader report={open} who={byId.get(open.employee_id)} onBack={() => setOpenId(null)} onOpenTask={onOpenTask} />
      ) : (
        <>
          <p className="text-xs text-ink-soft">이슈나 📋 레시피 실행이 끝나면 👑 팀장이 쓴 최종 보고예요. 최근 30개까지 보여요. 누르면 크게 열려요.</p>
          {error && <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
          {reports === null && !error && <p className="mt-3 text-sm text-ink-soft">보고함 여는 중… 📂</p>}
          {reports?.length === 0 && (
            <p className="mt-3 text-sm text-ink-soft">아직 들어온 보고가 없어요. 이슈나 📋 레시피 실행이 끝나면 팀장이 최종 보고를 넣어요.</p>
          )}
          <ul className="mt-3 space-y-2">
            {reports?.map((t) => {
              const who = byId.get(t.employee_id);
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    className="flex w-full items-start gap-3 rounded-2xl border-2 border-line bg-white p-3 text-left transition hover:border-brand"
                    onClick={() => setOpenId(t.id)}
                  >
                    {who ? <Avatar {...who} size={32} /> : <span className="w-8 text-center text-2xl">👤</span>}
                    <div className="min-w-0 flex-1">
                      <Badges report={t} />
                      <p className="mt-1 line-clamp-2 font-display text-base">{headline(t)}</p>
                      <p className="text-xs text-ink-soft">✍️ {who?.name ?? "나간 직원"}</p>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Modal>
  );
}

function headline(t: Task): string {
  return reportTitle(t) ?? (t.status === "failed" ? "보고를 쓰지 못했어요" : "보고 내용이 비어 있어요");
}

function Badges({ report: t }: { report: Task }) {
  const todos = ownerTodos(t.result);
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="rounded-full bg-[#fff1d6] px-2 py-0.5 font-bold text-[#b7791f]">{reportSource(t)}</span>
      {t.status === "failed" && <span className="rounded-full bg-[#ffeaea] px-2 py-0.5 font-bold text-[#d14b4b]">😵 보고 실패</span>}
      {todos > 0 && <span className="rounded-full bg-[#e3f1ff] px-2 py-0.5 font-bold text-[#2f7fc1]">🙋 할 일 {todos}건</span>}
      <span className="ml-auto text-ink-soft">{reportTime(t.finished_at ?? t.created_at)}</span>
    </div>
  );
}

/** One report, big: the whole window, larger text and line spacing. */
function Reader({
  report: t,
  who,
  onBack,
  onOpenTask,
}: {
  report: Task;
  who: Employee | undefined;
  onBack: () => void;
  onOpenTask: (employeeId: number, taskId: number) => void;
}) {
  return (
    <div>
      <div className="mb-3 flex items-center gap-2">
        <button type="button" className="btn btn-ghost !px-3 !py-1 !text-sm" onClick={onBack} autoFocus>
          ← 목록
        </button>
        <div className="min-w-0 flex-1">
          <Badges report={t} />
        </div>
      </div>
      <div className="flex items-center gap-2 text-sm text-ink-soft">
        {who ? <Avatar {...who} size={28} /> : <span className="text-xl">👤</span>}
        <span>✍️ {who?.name ?? "나간 직원"}</span>
        {t.cost_usd != null && <span className="ml-auto text-xs">{costLabel(t.cost_usd)}</span>}
      </div>
      <pre className="mt-3 whitespace-pre-wrap break-words rounded-2xl bg-cream p-5 font-sans text-[15px] leading-7">
        {t.result
          ? // still plain text: only the first line and "■ …" section lines get a stronger look
            t.result.split("\n").map((line, i) => (
              <span key={i}>
                <span className={i === 0 ? "font-display text-lg" : line.trimStart().startsWith("■") ? "font-bold" : undefined}>{line}</span>
                {"\n"}
              </span>
            ))
          : t.status === "failed"
            ? "실패 이유가 남지 않았어요."
            : "보고 내용이 비어 있어요."}
      </pre>
      <div className="mt-3 flex justify-end">
        {who ? (
          <button type="button" className="btn btn-ghost !px-3 !py-1 !text-sm" onClick={() => onOpenTask(who.id, t.id)}>
            📒 업무 일지에서 보기
          </button>
        ) : (
          <span className="text-xs text-ink-soft">나간 직원이라 업무 일지는 볼 수 없어요</span>
        )}
      </div>
    </div>
  );
}
