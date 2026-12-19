"use client";

import { useRef, useState } from "react";
import type { Employee } from "@/features/staff";
import type { Task } from "@/features/work";
import { relayApi } from "../api";
import { useRelayDetail } from "../hooks/useRelayDetail";
import { STATUS_LABEL, STEP_LABEL, canRetry, finalReport, isActive, newer, stepState, stepTask } from "../model/relay";
import type { Relay } from "../types";

/** One relay: each step with its employee, order, state and result; hand off, retry, stop, run again. */
export function RelayDetailView({
  relayId,
  listed,
  employees,
  onChanged,
  onRunAgain,
}: {
  relayId: number;
  /** From the office's list (live); an older relay may not be in it any more: the fetched one is used then. */
  listed: Relay | undefined;
  employees: Employee[];
  onChanged: (relay: Relay) => void;
  onRunAgain: (relay: Relay) => void;
}) {
  const { detail, error: loadError } = useRelayDetail(relayId);
  const relay = newer(listed, detail?.relay);
  if (!relay) return <p className="text-sm text-ink-soft" role={loadError ? "alert" : "status"}>{loadError ?? "불러오는 중…"}</p>;
  return <Detail key={relay.status} relay={relay} tasks={detail?.tasks ?? []} loadError={loadError} employees={employees} onChanged={onChanged} onRunAgain={onRunAgain} />;
}

/** Keyed by status: a pending "그만할까요?" does not outlive the state it was asked in. */
function Detail({
  relay,
  tasks,
  loadError,
  employees,
  onChanged,
  onRunAgain,
}: {
  relay: Relay;
  tasks: Task[];
  loadError: string | null;
  employees: Employee[];
  onChanged: (relay: Relay) => void;
  onRunAgain: (relay: Relay) => void;
}) {
  const [busy, setBusy] = useState(false);
  const sending = useRef(false); // a double click before React re-renders must not send twice
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const s = STATUS_LABEL[relay.status];
  const name = (id: number) => {
    const e = employees.find((x) => x.id === id);
    return e ? `${e.role_emoji} ${e.name}` : "떠난 직원";
  };
  const next = relay.steps[relay.at + 1];

  async function act(call: () => Promise<Relay>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      onChanged(await call());
      setStopping(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "하지 못했어요.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${s.cls}`}>{s.label}</span>
        <h3 className="mt-1 font-display text-lg">{relay.title}</h3>
        {relay.confirm_each && <p className="text-xs text-ink-soft">✋ 단계마다 확인하고 넘겨요</p>}
      </div>
      {relay.status === "failed" && relay.failure && (
        <p className="rounded-2xl bg-[#ffeaea] p-3 text-sm text-[#b23a3a]">😵 {relay.failure}</p>
      )}

      <ol className="space-y-2">
        {relay.steps.map((step, i) => {
          const state = stepState(relay, tasks, i);
          const task = stepTask(tasks, relay.id, i);
          const current = i === relay.at && isActive(relay);
          return (
            <li key={i} className={`rounded-2xl border-2 bg-white p-3 ${current ? "border-[#8cc4f5]" : "border-line"}`}>
              <div className="flex items-center gap-2 text-sm">
                <span className="font-display">{i + 1}단계</span>
                <span>{name(step.employee_id)}</span>
                <span className="ml-auto text-xs text-ink-soft">{STEP_LABEL[state]}</span>
              </div>
              <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-[13px] text-ink-soft" title={step.prompt}>{step.prompt}</p>
              {task?.result && (state === "done" || state === "failed") && (
                <details className="mt-2 text-[13px]" open={relay.status === "waiting" && i === relay.at}>
                  <summary className="cursor-pointer text-ink-soft">{state === "done" ? "📄 결과 보고" : "😵 실패 내용"}</summary>
                  <pre className="mt-1 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl bg-cream p-2 font-sans">{task.result}</pre>
                </details>
              )}
            </li>
          );
        })}
      </ol>

      <FinalReport relay={relay} report={finalReport(tasks, relay.id)} name={name} hasLead={employees.some((e) => e.is_lead)} />

      {(error || loadError) && <p className="text-sm text-red-500" role="alert">{error ?? loadError}</p>}

      <div className="flex flex-wrap gap-2">
        {relay.status === "waiting" && next && (
          <button className="btn btn-primary" disabled={busy} onClick={() => act(() => relayApi.handOff(relay.id))}>
            ▶ {name(next.employee_id)}에게 넘기기
          </button>
        )}
        {relay.status === "failed" &&
          (canRetry(relay, employees.map((e) => e.id)) ? (
            <button className="btn btn-primary" disabled={busy} onClick={() => act(() => relayApi.retry(relay.id))}>
              🔁 {relay.at + 1}단계부터 다시
            </button>
          ) : (
            <p className="w-full text-xs text-ink-soft">남은 단계의 직원이 사무실에 없어요. 🔁 다시 달리기로 직원을 바꿔 새로 출발해 주세요.</p>
          ))}
        {relay.status !== "running" && relay.status !== "waiting" && (
          <button className="btn btn-ghost" disabled={busy} onClick={() => onRunAgain(relay)} title="같은 단계를 새 이어 달리기 창에 채워요">
            🔁 다시 달리기
          </button>
        )}
        {(isActive(relay) || relay.status === "failed") &&
          (stopping ? (
            <span className="flex items-center gap-2 text-sm">
              {relay.status === "running" ? "하던 단계도 취소할까요?" : "그만할까요?"}
              <button className="btn btn-danger !px-2 !py-0.5 text-xs" disabled={busy} onClick={() => act(() => relayApi.cancel(relay.id))}>그만하기</button>
              <button className="btn btn-ghost !px-2 !py-0.5 text-xs" onClick={() => setStopping(false)}>아니요</button>
            </span>
          ) : (
            <button className="btn btn-ghost" disabled={busy} onClick={() => setStopping(true)}>■ 그만하기</button>
          ))}
      </div>
    </div>
  );
}

/** 📝 the lead's final report once every step ended (agent output: plain text only). */
function FinalReport({
  relay,
  report,
  name,
  hasLead,
}: {
  relay: Relay;
  report: Task | undefined;
  name: (id: number) => string;
  hasLead: boolean;
}) {
  // with a lead the report task may just not have arrived yet (the relay's own message comes first): say nothing
  if (!report)
    return relay.status === "done" && !hasLead ? (
      <p className="rounded-2xl bg-cream p-3 text-xs text-ink-soft">📝 최종 보고가 없어요. 끝날 때 👑 팀장이 있으면 팀장이 최종 보고를 써요.</p>
    ) : null;
  if (report.status === "queued" || report.status === "running")
    return <p className="rounded-2xl bg-[#e3f1ff] p-3 text-sm text-[#2f7fc1]">✍️ {name(report.employee_id)} 팀장이 최종 보고를 쓰는 중이에요…</p>;
  if (report.status === "cancelled") return <p className="rounded-2xl bg-cream p-3 text-xs text-ink-soft">📝 최종 보고가 취소됐어요.</p>;
  return (
    <details className="rounded-2xl border-2 border-[#ffd59a] bg-white p-3 text-[13px]" open>
      <summary className="cursor-pointer font-display text-sm">
        📝 최종 보고 <span className="text-xs text-ink-soft">— {name(report.employee_id)}</span>
      </summary>
      <pre className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-cream p-2 font-sans">
        {report.result || (report.status === "failed" ? "보고를 쓰지 못했어요." : "보고 내용이 비어 있어요.")}
      </pre>
    </details>
  );
}
