"use client";

import { useState } from "react";
import type { Employee } from "@/features/staff";
import { useWorkflows } from "../hooks/useWorkflows";
import type { WorkflowRun } from "../types";
import { WorkflowEditor } from "./WorkflowEditor";

type View = { kind: "workflow"; id: number } | { kind: "new" } | null;

/** 🧩 워크플로우 screen: saved workflows on the left, the canvas in the middle. */
export function WorkflowStudio({
  officeId,
  employees,
  lessMotion = false,
}: {
  officeId: number;
  employees: Employee[];
  lessMotion?: boolean;
}) {
  const { workflows, loaded, error, saved, removed } = useWorkflows(officeId);
  const [view, setView] = useState<View>(null);
  const [started, setStarted] = useState<WorkflowRun | null>(null);
  const open = view?.kind === "workflow" ? (workflows.find((w) => w.id === view.id) ?? null) : null;
  const shown: View = view?.kind === "workflow" && !open && loaded ? null : view;

  return (
    <div className={`grid min-h-0 flex-1 gap-4 lg:grid-cols-[240px_1fr] ${lessMotion ? "less-motion" : ""}`}>
      <aside className="card flex min-h-0 flex-col gap-3 overflow-y-auto p-3">
        <button type="button" className="btn btn-primary" onClick={() => setView({ kind: "new" })}>
          ＋ 새 워크플로우
        </button>
        <h2 className="px-1 font-display text-sm text-ink-soft">저장한 워크플로우</h2>
        {error && <p className="text-sm text-[#d14b4b]">{error}</p>}
        {loaded && workflows.length === 0 && <p className="px-1 text-sm text-ink-soft">아직 없어요.</p>}
        <ul className="flex flex-col gap-1">
          {workflows.map((w) => (
            <li key={w.id}>
              <button
                type="button"
                className={`w-full rounded-2xl px-3 py-2 text-left text-sm hover:bg-[#fff4ea] ${
                  shown?.kind === "workflow" && shown.id === w.id ? "bg-[#ffeee3] font-display" : ""
                }`}
                onClick={() => setView({ kind: "workflow", id: w.id })}
              >
                🧩 {w.title}
                <span className="block text-[11px] text-ink-soft">
                  노드 {w.nodes.length}개{w.blanks.length > 0 && ` · 빈칸 ${w.blanks.join(", ")}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className="flex min-h-0 min-w-0 flex-col gap-3">
        {started && (
          <p className="rounded-2xl bg-[#e8f8ef] px-3 py-2 text-sm" role="status">
            ▶ &ldquo;{started.title}&rdquo; 실행을 시작했어요.
          </p>
        )}
        {shown?.kind === "new" && (
          <WorkflowEditor
            key="new"
            officeId={officeId}
            workflow={null}
            employees={employees}
            onSaved={(w) => {
              saved(w);
              setView({ kind: "workflow", id: w.id });
            }}
            onRemoved={removed}
            onStarted={setStarted}
          />
        )}
        {shown?.kind === "workflow" && open && (
          <WorkflowEditor
            key={open.id}
            officeId={officeId}
            workflow={open}
            employees={employees}
            onSaved={saved}
            onRemoved={(id) => {
              removed(id);
              setView(null);
            }}
            onStarted={setStarted}
          />
        )}
        {!shown && (
          <div className="card flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-ink-soft">
            <p className="text-4xl">🧩</p>
            <p>직원 노드를 화살표로 이어 워크플로우를 그려요.</p>
            <p className="text-sm">한 사람이 끝나면 둘이 동시에, 둘 다 끝나면 한 사람이 두 결과를 받아 마무리할 수 있어요.</p>
          </div>
        )}
      </section>
    </div>
  );
}
