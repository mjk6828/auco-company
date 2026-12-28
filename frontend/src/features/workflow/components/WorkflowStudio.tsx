"use client";

import { useRecipeUsage } from "@/features/usage";
import { useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Employee } from "@/features/staff";
import type { Approval } from "@/features/work";
import { useRunAlerts } from "../hooks/useRunAlerts";
import { useRuns } from "../hooks/useRuns";
import { useSchedules } from "../hooks/useSchedules";
import { useWorkflows } from "../hooks/useWorkflows";
import { newRecipeOf } from "../model/aiDraft";
import { lastRunOf } from "../model/recipe";
import { schedulesOf } from "../model/schedule";
import type { WorkflowDraft } from "../types";
import { DraftDialog } from "./DraftDialog";
import { RecipeCard } from "./RecipeCard";
import { RecipeImportDialog } from "./RecipeImportDialog";
import { ResultShelf } from "./ResultShelf";
import { RunList } from "./RunList";
import { RunView } from "./RunView";
import { type AskedFirst, WorkflowEditor } from "./WorkflowEditor";

/** 💬 결과로 고치기: the editor opens and asks right away with the owner's words, looking at this run (`n`: a fresh
 * editor for each ask). */
type Fix = { runId: number; words: string; n: number };

type View =
  | { kind: "workflow"; id: number; schedules?: boolean; fix?: Fix }
  // `start`: a ✨ AI draft (or 📦 a recipe from a `file`) to begin from (each new recipe opens a fresh editor: `n`)
  | { kind: "new"; start?: WorkflowDraft; file?: boolean; advice?: string; asked?: AskedFirst; n?: number }
  // `again`: opened to pick another candidate 🙋 (each press opens it afresh)
  | { kind: "run"; id: number; fromShelf?: boolean; again?: number }
  | { kind: "results" }
  | null;

let drafts = 0;
let fixes = 0;
let agains = 0;

/** Where the screen opens: `?w=<id>` a workflow (`&schedule=1` with its ⏰ window), `?run=<id>` a run,
 * `?results=1` the 🎁 shelf. */
function viewFrom(params: URLSearchParams): View {
  const w = Number(params.get("w"));
  if (Number.isInteger(w) && w > 0) return { kind: "workflow", id: w, schedules: params.get("schedule") === "1" };
  const run = Number(params.get("run"));
  if (Number.isInteger(run) && run > 0) return { kind: "run", id: run };
  if (params.get("results") === "1") return { kind: "results" };
  return null;
}

/** 📋 레시피 screen: recipe cards first (▶ 돌리기 · ⏰ · ⋯ 고급), a run's steps and 결과물, the editor (📋 steps or the
 * 🧩 picture). ＋ 새 레시피 starts by saying what to do (✨ 말로 짜기). */
export function WorkflowStudio({
  officeId,
  employees,
  lessMotion = false,
  approvals = [],
}: {
  officeId: number;
  employees: Employee[];
  lessMotion?: boolean;
  /** The office's waiting 🙋 approvals (a run shows which nodes ask). */
  approvals?: Approval[];
}) {
  const { workflows, loaded, error, saved, removed } = useWorkflows(officeId);
  const recipeUsage = useRecipeUsage(officeId); // 💰 each card's mean
  const params = useSearchParams();
  const [view, setView] = useState<View>(() => viewFrom(params));
  const sched = useSchedules(officeId);
  const { runs, error: runsError, changed } = useRuns(officeId);
  // the open editor has unsaved changes: leaving it asks first
  const dirty = useRef(false);
  const [leaving, setLeaving] = useState<View | undefined>(undefined);
  const arriving = leaving?.kind === "new" && leaving.start !== undefined;
  const arrivingFile = leaving?.kind === "new" && leaving.file === true;
  const [drawing, setDrawing] = useState(false);
  const [importing, setImporting] = useState(false); // 📦 파일로 가져오기
  const [looking, setLooking] = useState(""); // 🎁 what is searched for, kept while a result is open
  const markDirty = (d: boolean) => {
    dirty.current = d;
  };
  function go(next: View) {
    // a finished ✨ draft waiting for the owner's word is never replaced by going somewhere else
    if (dirty.current && arriving && !(next?.kind === "new" && next.start)) return;
    if (dirty.current) return setLeaving(next);
    leave(next);
  }
  function leave(next: View) {
    // a ✨ draft is unsaved from the start: leaving it asks first even before any change
    dirty.current = next?.kind === "new" && next.start !== undefined;
    setLeaving(undefined);
    setView(next);
  }
  useRunAlerts(officeId, runs, (id) => (view?.kind === "run" && view.id === id ? undefined : go({ kind: "run", id }))); // unsaved work asks first
  // Next keeps this screen while another is shown: coming back by a link that names a view opens that view
  const arrive = useEffectEvent(() => {
    const next = viewFrom(params);
    if (next && !(view?.kind === next.kind && "id" in view && "id" in next && view.id === next.id)) go(next);
  });
  useEffect(() => arrive(), [params]);
  const open = view?.kind === "workflow" ? (workflows.find((w) => w.id === view.id) ?? null) : null;
  const shown: View = view?.kind === "workflow" && !open && loaded ? null : view;

  return (
    <div className={`grid min-h-0 flex-1 gap-4 lg:grid-cols-[240px_1fr] ${lessMotion ? "less-motion" : ""}`}>
      <aside className="card flex min-h-0 flex-col gap-3 overflow-y-auto p-3">
        <button
          type="button"
          className={`btn ${shown === null ? "btn-primary" : "btn-ghost"}`}
          onClick={() => go(null)}
        >
          📋 레시피 목록
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={arriving}
          onClick={() => setDrawing(true)}
          title="하고 싶은 일을 한 줄로 적으면 지금 직원들로 초안을 짜요"
        >
          ＋ 새 레시피
        </button>
        <button type="button" className="btn btn-ghost" disabled={arriving} onClick={() => setImporting(true)} title="내보낸 레시피 파일을 새 레시피로 열어요">
          📦 파일로 가져오기
        </button>
        <button
          type="button"
          className={`btn ${shown?.kind === "results" ? "btn-primary" : "btn-ghost"}`}
          onClick={() => go({ kind: "results" })}
          title="끝난 결과물을 제목으로 찾아요"
        >
          🎁 결과물 보관함
        </button>
        {error && <p className="text-sm text-[#d14b4b]">{error}</p>}
        <h2 className="mt-2 px-1 font-display text-sm text-ink-soft">최근 실행</h2>
        {runsError && <p className="text-sm text-[#d14b4b]">{runsError}</p>}
        {runs.length === 0 && !runsError && <p className="px-1 text-sm text-ink-soft">아직 없어요.</p>}
        <RunList
          runs={runs}
          workflows={workflows}
          selected={shown?.kind === "run" ? shown.id : null}
          // the one already open stays as it is (a pick under way, too)
          onOpen={(id) => (shown?.kind === "run" && shown.id === id ? undefined : go({ kind: "run", id }))}
          onPickAgain={(id) => go({ kind: "run", id, again: ++agains })}
        />
      </aside>

      <section className="flex min-h-0 min-w-0 flex-col gap-3">
        {leaving !== undefined && (
          <p className="flex flex-wrap items-center gap-2 rounded-2xl bg-[#fff3d6] px-3 py-2 text-sm" role="alert">
            {arriving
              ? arrivingFile
                ? "저장하지 않은 레시피가 있어요. 버리고 파일의 레시피를 열까요?"
                : "✨ 초안이 왔어요. 저장하지 않은 지금 레시피를 버리고 초안을 열까요?"
              : "저장하지 않은 레시피가 있어요. 버리고 이동할까요?"}
            <button type="button" className="btn btn-danger !py-1" onClick={() => leave(leaving)}>
              {arrivingFile ? "버리고 파일 열기" : arriving ? "버리고 초안 열기" : "버리고 이동"}
            </button>
            <button type="button" className="btn btn-ghost !py-1" onClick={() => setLeaving(undefined)}>
              {arrivingFile ? "파일 닫고 계속 고치기" : arriving ? "초안 버리기" : "계속 고치기"}
            </button>
          </p>
        )}
        {shown?.kind === "new" && (
          <WorkflowEditor
            key={`new-${shown.n ?? 0}`}
            officeId={officeId}
            workflow={null}
            initial={shown.start}
            fromFile={shown.file}
            advice={shown.advice}
            asked={shown.asked}
            employees={employees}
            onDirty={markDirty}
            onSaved={(w) => {
              saved(w);
              leave(arriving && leaving ? leaving : { kind: "workflow", id: w.id }); // the ✨ draft that waited opens now
            }}
            onRemoved={removed}
            onStarted={(r) => {
              changed(r);
              leave({ kind: "run", id: r.id });
            }}
          />
        )}
        {shown?.kind === "workflow" && open && (
          <WorkflowEditor
            key={`${open.id}-${shown.fix?.n ?? 0}`}
            officeId={officeId}
            workflow={open}
            fix={shown.fix}
            employees={employees}
            onDirty={markDirty}
            onSaved={saved}
            schedules={schedulesOf(sched.schedules, open.id)}
            onScheduleSaved={sched.saved}
            onScheduleRemoved={sched.removed}
            onOpenRun={(id) => go({ kind: "run", id })}
            showSchedules={shown.schedules}
            onRemoved={(id) => {
              removed(id);
              leave(null);
            }}
            onStarted={(r) => {
              changed(r);
              leave({ kind: "run", id: r.id });
            }}
          />
        )}
        {shown?.kind === "results" && (
          <ResultShelf
            officeId={officeId}
            query={looking}
            onQuery={setLooking}
            onOpen={(id) => go({ kind: "run", id, fromShelf: true })}
          />
        )}
        {shown?.kind === "run" && shown.fromShelf && (
          <button type="button" className="self-start text-sm text-ink-soft underline" onClick={() => go({ kind: "results" })}>
            ← 보관함으로
          </button>
        )}
        {shown?.kind === "run" && (
          <RunView
            key={`${shown.id}-${shown.again ?? 0}`}
            runId={shown.id}
            pickAgainNow={shown.again !== undefined}
            listed={runs.find((r) => r.id === shown.id) ?? null}
            employees={employees}
            onChanged={changed}
            onOpenWorkflow={(id) => setView({ kind: "workflow", id })}
            approvals={approvals}
            workflows={workflows}
            onFixRecipe={(id, runId, words) => go({ kind: "workflow", id, fix: { runId, words, n: ++fixes } })}
            onStarted={(r) => {
              changed(r);
              go({ kind: "run", id: r.id });
            }}
          />
        )}
        {!shown && loaded && workflows.length === 0 && (
          <div className="card flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-ink-soft">
            <p className="text-4xl">📋</p>
            <p>아직 레시피가 없어요.</p>
            <p className="text-sm">하고 싶은 일을 한 줄로 말하면 ✨ 지금 직원들로 초안을 짜 드려요. 읽어 보고 조금씩 고쳐 쓰면 돼요.</p>
            <button type="button" className="btn btn-primary mt-2" onClick={() => setDrawing(true)}>
              ＋ 새 레시피
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setImporting(true)}>
              📦 파일로 가져오기
            </button>
          </div>
        )}
        {!shown && workflows.length > 0 && (
          <div className="grid content-start gap-3 overflow-y-auto md:grid-cols-2 xl:grid-cols-3">
            {workflows.map((w) => (
              <RecipeCard
                key={w.id}
                workflow={w}
                employees={employees}
                last={lastRunOf(runs, w)}
                schedules={schedulesOf(sched.schedules, w.id)}
                usage={recipeUsage.get(w.id)}
                edit={() => go({ kind: "workflow", id: w.id })}
                schedule={() => go({ kind: "workflow", id: w.id, schedules: true })}
                openRun={(id) => () => go({ kind: "run", id })}
                onSaved={saved}
                onStarted={(r) => {
                  changed(r);
                  go({ kind: "run", id: r.id });
                }}
              />
            ))}
          </div>
        )}
      </section>
      {importing && (
        <RecipeImportDialog
          employees={employees}
          onClose={() => setImporting(false)}
          onOpen={(d) => {
            setImporting(false);
            go({ kind: "new", start: d, file: true, n: ++drafts });
          }}
        />
      )}
      {drawing && (
        <DraftDialog
          officeId={officeId}
          employees={employees.length}
          onClose={() => setDrawing(false)}
          onDrawn={(d, answers, longAsked) => {
            setDrawing(false);
            go({ kind: "new", start: newRecipeOf(d), advice: d.advice, asked: { answers, because: d.because ?? [], longAsked }, n: ++drafts });
          }}
          onBlank={() => {
            setDrawing(false);
            go({ kind: "new", n: ++drafts });
          }}
        />
      )}
    </div>
  );
}
