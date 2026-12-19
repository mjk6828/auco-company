"use client";

import { useEffect, useRef } from "react";
import { workApi } from "../api";
import { useTaskEvents } from "../hooks/useTaskEvents";
import { EVENT_ICON, TASK_STATUS, clockTime, kindTag } from "../model/display";
import type { Task, TaskEvent } from "../types";

/** One entry of an employee's work log: prompt, live event list, result, cancel. */
export function TaskCard({ task, open, onToggle, liveEvents }: { task: Task; open: boolean; onToggle: () => void; liveEvents: TaskEvent[] }) {
  const { events: all, loading, error } = useTaskEvents(task, open, liveEvents);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) bottom.current?.scrollIntoView({ block: "nearest" });
  }, [open, all.length]);

  const s = TASK_STATUS[task.status];
  const tag = kindTag(task.kind, task.relay_step);
  const active = task.status === "running" || task.status === "queued";
  return (
    <div className="rounded-2xl border-2 border-line bg-white">
      <button className="flex w-full items-start gap-2 p-3 text-left" onClick={onToggle}>
        <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${s.cls}`}>{s.label}</span>
        {tag && (
          <span className="mt-0.5 shrink-0 rounded-full bg-[#fff1d6] px-2 py-0.5 text-[11px] font-bold text-[#b7791f]" title={tag.title}>
            {tag.label}
          </span>
        )}
        <span className={`flex-1 text-sm ${open ? "" : "line-clamp-2"}`}>{task.prompt}</span>
        <span className="shrink-0 text-[11px] text-ink-soft">{clockTime(task.created_at)}</span>
      </button>
      {open && (
        <div className="border-t-2 border-dashed border-line px-3 pb-3 pt-2">
          {error && <p className="text-xs text-red-500">{error}</p>}
          {loading && <p className="text-xs text-ink-soft">불러오는 중…</p>}
          <ol className="max-h-72 space-y-1.5 overflow-y-auto text-[13px]">
            {all.map((ev) => (
              <li key={ev.id} className={`flex gap-1.5 ${ev.kind === "result" ? "rounded-xl bg-[#effbf3] p-2" : ""}`}>
                <span className="shrink-0">{EVENT_ICON[ev.kind]}</span>
                <span className={`break-words ${ev.kind === "tool" ? "font-mono text-xs text-ink-soft" : ""}`}>{ev.summary}</span>
              </li>
            ))}
            {task.status === "running" && <li className="animate-pulse text-ink-soft">⌨️ 일하는 중…</li>}
            <div ref={bottom} />
          </ol>
          {task.status === "done" && task.result && task.result.length > 400 && (
            <details className="mt-2 text-[13px]">
              <summary className="cursor-pointer text-ink-soft">전체 보고서 보기</summary>
              <pre className="mt-1 whitespace-pre-wrap rounded-xl bg-cream p-2 font-sans">{task.result}</pre>
            </details>
          )}
          <div className="mt-2 flex items-center justify-between text-[11px] text-ink-soft">
            <span>{task.cost_usd != null ? `💰 $${task.cost_usd.toFixed(4)}` : ""}</span>
            {active && (
              <button className="btn btn-danger !px-2 !py-0.5 !text-xs" onClick={() => workApi.cancel(task.id).catch(() => {})}>
                업무 취소
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
