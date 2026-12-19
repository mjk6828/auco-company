"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import type { Employee } from "@/features/staff";
import { type Approval, TASK_STATUS, type Task } from "@/features/work";
import { workflowApi } from "../api";
import { useRunDetail } from "../hooks/useRunDetail";
import { RUN_STATUS, askingNodes, canCancel, canHandOff, finalReport, newer, nodeTasks } from "../model/run";
import type { WorkflowRun } from "../types";
import { STATE_LOOK, type Selection, WorkflowCanvas } from "./WorkflowCanvas";

/** One run on the canvas: node states live, the picked node's result, ▶ 넘기기 · 🔁 다시 · ■ 그만하기. */
export function RunView({
  runId,
  listed,
  employees,
  onChanged,
  onOpenWorkflow,
  approvals = [],
}: {
  runId: number;
  /** The run as the list knows it (live): whichever copy is newer wins. */
  listed: WorkflowRun | null;
  employees: Employee[];
  onChanged: (r: WorkflowRun) => void;
  onOpenWorkflow?: (workflowId: number) => void;
  /** The office's waiting 🙋 approvals: nodes asking for one say so. */
  approvals?: Approval[];
}) {
  const { detail, error } = useRunDetail(runId);
  const run = newer(listed, detail?.run);
  const [selected, setSelected] = useState<Selection>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const sending = useRef(false);

  if (!run) return <div className="card flex flex-1 items-center justify-center text-ink-soft">{error ?? "불러오는 중…"}</div>;

  const status = RUN_STATUS[run.status];
  const node = selected?.kind === "node" ? run.nodes.find((n) => n.id === selected.id) : undefined;
  const tries = node && detail ? nodeTasks(detail.tasks, node.id) : [];
  const last = tries[tries.length - 1];
  const nameOf = (id: number | null) => employees.find((e) => e.id === id)?.name ?? "떠난 직원";
  const waiting = run.nodes.filter((n) => canHandOff(run, n.id));
  const asking = detail ? askingNodes(detail.tasks, approvals) : new Set<string>();

  async function act(work: () => Promise<WorkflowRun>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setNote(null);
    try {
      onChanged(await work());
      setStopping(false);
    } catch (err) {
      setNote((err as Error).message);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 truncate font-display text-xl">🧩 {run.title}</h2>
        <span className={`rounded-full px-2.5 py-0.5 text-sm ${status.cls}`}>{status.label}</span>
        {run.schedule_id !== null && (
          <span className="rounded-full bg-[#eef6ff] px-2.5 py-0.5 text-sm" title="예약으로 시작한 실행이에요">
            ⏰ 예약 실행
          </span>
        )}
        {run.workflow_id !== null && onOpenWorkflow && (
          <button type="button" className="text-sm text-ink-soft underline" onClick={() => onOpenWorkflow(run.workflow_id!)}>
            그림 열기
          </button>
        )}
        <span className="ml-auto" />
        {run.status === "failed" && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act(() => workflowApi.retry(run.id))}>
            🔁 실패한 곳부터 다시
          </button>
        )}
        {canCancel(run) &&
          (stopping ? (
            <span className="flex items-center gap-1 text-sm">
              그만할까요? 일하던 업무도 멈춰요.
              <button type="button" className="btn btn-danger !py-1" disabled={busy} onClick={() => act(() => workflowApi.cancel(run.id))}>
                ■ 그만하기
              </button>
              <button type="button" className="btn btn-ghost !py-1" onClick={() => setStopping(false)}>
                아니요
              </button>
            </span>
          ) : (
            <button type="button" className="btn btn-ghost" onClick={() => setStopping(true)}>
              ■ 그만하기
            </button>
          ))}
      </div>

      {run.failure && <p className="rounded-2xl bg-[#ffecec] px-3 py-2 text-sm text-[#c24a4a]">😵 {run.failure}</p>}
      {waiting.length > 0 && (
        <p className="rounded-2xl bg-[#ffe6ee] px-3 py-2 text-sm" role="status">
          ✋ {waiting.map((n) => nameOf(n.employee_id)).join(", ")}의 결과를 확인하고 넘겨 주세요. 노드를 누르면 결과가 보여요.
        </p>
      )}
      {Object.keys(run.inputs).length > 0 && (
        <p className="truncate text-xs text-ink-soft">
          빈칸: {Object.entries(run.inputs).map(([k, v]) => `{${k}} = ${v}`).join(" · ")}
        </p>
      )}
      {note && <p className="text-sm text-[#d14b4b]">{note}</p>}
      {asking.size > 0 && (
        <p className="rounded-xl border-2 border-[#ffd36e] bg-[#fffaf0] px-3 py-2 text-sm" role="status">
          🙋 {asking.size}곳에서 직원이 허락을 기다려요. 답할 때까지 그 노드는 멈춰 있어요.{" "}
          <Link href={`/office/${run.office_id}`} className="underline">사무실에서 답하기</Link>
        </p>
      )}
      {run.status === "done" && detail && (
        <FinalReport
          report={finalReport(detail.tasks)}
          nameOf={nameOf}
          hasLead={employees.some((e) => e.is_lead)}
        />
      )}

      <div className={`grid min-h-0 flex-1 gap-3 ${node ? "lg:grid-cols-[1fr_360px]" : ""}`}>
        <div className="min-h-[420px] min-w-0">
          <WorkflowCanvas
            nodes={run.nodes}
            edges={run.edges}
            employees={employees}
            selected={selected}
            onSelect={setSelected}
            states={run.states}
            asking={asking}
          />
        </div>
        {node && (
          <aside className="card flex flex-col gap-3 overflow-y-auto p-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg">{nameOf(node.employee_id)}</h3>
              <span className="text-sm">{STATE_LOOK[run.states[node.id]].label}</span>
            </div>
            {asking.has(node.id) && (
              <p className="rounded-xl bg-[#fffaf0] p-2 text-sm">
                🙋 이 직원이 허락을 기다려요.{" "}
                <Link href={`/office/${run.office_id}`} className="underline">사무실에서 답해 주세요</Link>
              </p>
            )}
            {canHandOff(run, node.id) && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => act(() => workflowApi.handOff(run.id, node.id))}
              >
                ▶ 다음으로 넘기기
              </button>
            )}
            <details>
              <summary className="cursor-pointer text-sm text-ink-soft">내가 쓴 지시</summary>
              <p className="mt-1 whitespace-pre-wrap text-sm">{node.prompt}</p>
            </details>
            <div>
              <p className="label">
                결과 보고 {last && <span className="text-ink-soft">({TASK_STATUS[last.status].label})</span>}
                {tries.length > 1 && <span className="ml-1 text-xs text-ink-soft">· {tries.length}번째 시도</span>}
              </p>
              {last?.result ? (
                <pre className="mt-1 max-h-[50vh] overflow-auto whitespace-pre-wrap rounded-2xl bg-[#fffaf3] p-3 text-xs leading-relaxed">
                  {last.result}
                </pre>
              ) : (
                <p className="text-sm text-ink-soft">{last ? "아직 결과가 없어요." : "아직 시작하지 않았어요."}</p>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

/** 📝 the 👑 lead's final report once every node ended (agent output: plain text only). */
function FinalReport({
  report,
  nameOf,
  hasLead,
}: {
  report: Task | undefined;
  nameOf: (id: number | null) => string;
  hasLead: boolean;
}) {
  // with a lead the report task may just not have arrived yet (the run's own message comes first): say nothing
  if (!report)
    return hasLead ? null : (
      <p className="rounded-2xl bg-cream px-3 py-2 text-xs text-ink-soft">
        📝 최종 보고가 없어요. 끝날 때 👑 팀장이 있으면 팀장이 최종 보고를 써요.
      </p>
    );
  if (report.status === "queued" || report.status === "running")
    return (
      <p className="rounded-2xl bg-[#e3f1ff] px-3 py-2 text-sm text-[#2f7fc1]">
        ✍️ {nameOf(report.employee_id)} 팀장이 최종 보고를 쓰는 중이에요…
      </p>
    );
  if (report.status === "cancelled")
    return <p className="rounded-2xl bg-cream px-3 py-2 text-xs text-ink-soft">📝 최종 보고가 취소됐어요.</p>;
  return (
    <details className="rounded-2xl border-2 border-[#ffd59a] bg-white p-3 text-[13px]" open>
      <summary className="cursor-pointer font-display text-sm">
        📝 최종 보고 <span className="text-xs text-ink-soft">— {nameOf(report.employee_id)}</span>
      </summary>
      <pre className="mt-2 max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-cream p-2 font-sans">
        {report.result || (report.status === "failed" ? "보고를 쓰지 못했어요." : "보고 내용이 비어 있어요.")}
      </pre>
    </details>
  );
}
