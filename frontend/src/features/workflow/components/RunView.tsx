"use client";

import { pair, runParts, useRunUsage } from "@/features/usage";
import { useRef, useState } from "react";
import Link from "next/link";
import { Avatar, type Employee } from "@/features/staff";
import { type Approval, TASK_STATUS, type Task } from "@/features/work";
import { workflowApi } from "../api";
import { useRunDetail } from "../hooks/useRunDetail";
import { MAX_ASK, askProblem } from "../model/aiDraft";
import { formatOf } from "../model/exportResult";
import { RATINGS, STEP_STATE, type StepRow, deliverableText, nextRating, runDeliverable, shortValue, stepRows } from "../model/recipe";
import {
  askingNodes,
  canCancel,
  canHandOff,
  choiceLine,
  choicesAt,
  finalReport,
  isActive,
  newer,
  nodeTasks,
  ownerPicks,
  pathLabel,
  roundsOf,
  statusLook,
  stepNames,
} from "../model/run";
import { type UnsavedEdit, keepUnsaved, readUnsaved, shownText } from "../model/resultEdit";
import type { EditedResult, RunDetail, Workflow, WorkflowRun } from "../types";
import { PickCard } from "./PickCard";
import { RunPublishing } from "./Publish";
import { ResultEditor } from "./ResultEditor";
import { ResultTools } from "./ResultTools";
import { copyText } from "./clipboard";
import { STATE_LOOK, type Selection, WorkflowCanvas } from "./WorkflowCanvas";

/** One run: its steps in order (the canvas under 자세히), the picked step's result, ▶ 넘기기 · 🔁 다시 · ■ 그만하기,
 * and once done the 결과물 card (📋 복사, 👍/✏️/👎, 💬 이 결과로 레시피 고치기). */
export function RunView({
  runId,
  listed,
  employees,
  onChanged,
  onOpenWorkflow,
  approvals = [],
  workflows = [],
  onFixRecipe,
  onStarted,
  pickAgainNow = false,
}: {
  runId: number;
  /** The run as the list knows it (live): whichever copy is newer wins. */
  listed: WorkflowRun | null;
  employees: Employee[];
  onChanged: (r: WorkflowRun) => void;
  onOpenWorkflow?: (workflowId: number) => void;
  /** The office's waiting 🙋 approvals: nodes asking for one say so. */
  approvals?: Approval[];
  /** The office's recipes: the run's own one says where 📤 올리기 goes. */
  workflows?: Workflow[];
  /** 💬 이 결과로 레시피 고치기: open the run's recipe and change it with these words, looking at this run. */
  onFixRecipe?: (workflowId: number, runId: number, words: string) => void;
  /** 🙋 다른 후보로 또 하기 started a new run: show it. */
  onStarted?: (r: WorkflowRun) => void;
  /** Opened from the list's 🙋 button: the candidates are already open. */
  pickAgainNow?: boolean;
}) {
  const { detail, error, setEdited } = useRunDetail(runId);
  const run = newer(listed, detail?.run);
  const [selected, setSelected] = useState<Selection>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [graph, setGraph] = useState(false);
  // 🙋 the step being picked from again (undefined: the first one, once the run is here)
  const [asked, setAgain] = useState<string | null | undefined>(pickAgainNow ? undefined : null);
  const [closed, setClosed] = useState<string | null>(null); // … whose card was just closed: focus goes back to its button
  const sending = useRef(false);

  if (!run) return <div className="card flex flex-1 items-center justify-center text-ink-soft">{error ?? "불러오는 중…"}</div>;

  const status = statusLook(run);
  const node = selected?.kind === "node" ? run.nodes.find((n) => n.id === selected.id) : undefined;
  const tries = node && detail ? nodeTasks(detail.tasks, node.id) : [];
  const last = tries[tries.length - 1];
  const nameOf = (id: number | null) => employees.find((e) => e.id === id)?.name ?? "떠난 직원";
  const waiting = run.nodes.filter((n) => canHandOff(run, n.id) && !n.choose);
  const toPick = (detail?.to_pick ?? []).filter((p) => canHandOff(run, p.node));
  const pickAgain = onStarted && !isActive(run) ? (detail?.pick_again ?? []) : [];
  const again = asked === undefined ? (pickAgain[0]?.node ?? null) : asked;
  const picking = pickAgain.some((p) => p.node === again); // its card shows the note itself
  const picks = ownerPicks(run);
  const names = stepNames(run, nameOf);
  const asking = detail ? askingNodes(detail.tasks, approvals) : new Set<string>();

  async function act(work: () => Promise<WorkflowRun>, done: (r: WorkflowRun) => void = onChanged) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setNote(null);
    try {
      done(await work());
      setStopping(false);
    } catch (err) {
      setNote((err as Error).message);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 truncate font-display text-xl">📋 {run.title}</h2>
        <span className={`rounded-full px-2.5 py-0.5 text-sm ${status.cls}`}>{status.label}</span>
        {run.schedule_id !== null && (
          <span className="rounded-full bg-[#eef6ff] px-2.5 py-0.5 text-sm" title="예약으로 시작한 실행이에요">
            ⏰ 예약 실행
          </span>
        )}
        <RunUsageBadge runId={run.id} status={run.status} />
        {run.workflow_id !== null && onOpenWorkflow && (
          <button type="button" className="text-sm text-ink-soft underline" onClick={() => onOpenWorkflow(run.workflow_id!)}>
            고급: 순서 고치기
          </button>
        )}
        <span className="ml-auto" />
        {run.status === "failed" && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => {
              setAgain(null);
              act(() => workflowApi.retry(run.id));
            }}>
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
          ✋ {waiting.map((n) => nameOf(n.employee_id)).join(", ")}의 결과를 확인하고 넘겨 주세요. 단계를 누르면 결과가 보여요.
        </p>
      )}
      {picks.length > 0 && (
        <p className="rounded-2xl bg-[#ffe6ee] px-3 py-2 text-sm" role="status">
          🙋 앱이 {picks.map((c) => names.get(c.node) ?? "단계").join(", ")} 다음 길을 고르지 못했어요. 아래 단계 목록에서 직접
          골라 주세요.
        </p>
      )}
      {toPick.map((p) => (
        <PickCard
          key={`${p.node}-${p.task_id}`}
          ask={p}
          from={names.get(p.node) ?? "단계"}
          report={detail?.tasks.find((t) => t.id === p.task_id)?.result ?? ""}
          busy={busy}
          onPick={(pick) => act(() => workflowApi.handOffPick(run.id, p.node, pick))}
        />
      ))}
      {Object.values(run.picks ?? {}).map((p, i) => (
        <p key={i} className="break-words rounded-2xl bg-[#f3efff] px-3 py-2 text-sm">
          {p.by_app ? "⭐ 앱이 고른 것" : "🙋 고른 것"}: <b>{p.name}</b>
          {p.own && <span className="text-ink-soft"> (직접 적음)</span>}
        </p>
      ))}
      {run.again_of != null && (
        <p className="text-xs text-ink-soft">고르기 전 단계는 다시 하지 않고 앞 실행의 결과를 가져왔어요(처음 조사: 실행 #{run.again_of}).</p>
      )}
      {pickAgain.map((p) =>
        again === p.node ? (
          <PickCard
            key={`again-${p.node}-${p.task_id}`}
            again
            ask={p}
            from={names.get(p.node) ?? "단계"}
            report={detail?.tasks.find((t) => t.id === p.task_id)?.result ?? ""}
            busy={busy}
            problem={note}
            onClose={() => {
              setAgain(null);
              setClosed(p.node);
              setNote(null);
            }}
            onPick={(pick) => act(() => workflowApi.pickAgain(run.id, p.node, pick), onStarted)}
          />
        ) : (
          <button
            key={`again-${p.node}`}
            type="button"
            className="btn btn-ghost self-start"
            autoFocus={closed === p.node}
            onClick={() => {
              setAgain(p.node);
              setNote(null);
            }}
          >
            🙋 다른 후보로 또 하기{pickAgain.length > 1 && ` (${names.get(p.node) ?? "단계"})`}
          </button>
        ),
      )}
      {Object.keys(run.inputs).length > 0 && (
        <p className="truncate text-xs text-ink-soft">
          채운 칸: {Object.entries(run.inputs).map(([k, v]) => `${k} = ${shortValue(v)}`).join(" · ")}
        </p>
      )}
      {note && !picking && <p className="text-sm text-[#d14b4b]">{note}</p>}
      {asking.size > 0 && (
        <p className="rounded-xl border-2 border-[#ffd36e] bg-[#fffaf0] px-3 py-2 text-sm" role="status">
          🙋 {asking.size}곳에서 직원이 허락을 기다려요. 답할 때까지 그 단계는 멈춰 있어요.{" "}
          <Link href={`/office/${run.office_id}`} className="underline">사무실에서 답하기</Link>
        </p>
      )}
      {run.status === "done" && detail && (
        <DeliverableCard
          run={run}
          detail={detail}
          onChanged={onChanged}
          onEdited={setEdited}
          workflow={workflows.find((w) => w.id === run.workflow_id) ?? null}
          onFix={onFixRecipe}
        />
      )}
      {run.status === "done" && detail && (
        <FinalReport
          report={finalReport(detail.tasks)}
          nameOf={nameOf}
          hasLead={employees.some((e) => e.is_lead)}
        />
      )}

      <div className={`grid gap-3 ${node ? "lg:grid-cols-[1fr_360px]" : ""}`}>
        <div className="flex min-w-0 flex-col gap-2">
          <StepList
            rows={stepRows(run, asking)}
            employees={employees}
            selected={node?.id ?? null}
            onPick={(id) => setSelected(node?.id === id ? null : { kind: "node", id })}
            run={run}
            names={names}
            busy={busy}
            onPath={(nodeId, target) => act(() => workflowApi.pickPath(run.id, nodeId, { source: nodeId, target }))}
          />
          <button type="button" className="self-start text-sm text-ink-soft underline" onClick={() => setGraph((v) => !v)} aria-expanded={graph}>
            {graph ? "▾ 그림 접기" : "▸ 자세히: 그림으로 보기"}
          </button>
          {graph && (
            <div className="h-[420px] min-w-0">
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
          )}
        </div>
        {node && (
          <aside className="card flex max-h-[80vh] flex-col gap-3 overflow-y-auto p-4 lg:sticky lg:top-0">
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
            {canHandOff(run, node.id) && !node.choose && (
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

/** The run's steps in arrow order: "1. 도토리 — 🏃 하는 중". Picking one shows its result. Under a 갈림길 step: its
 * 🔀 기록 (the app's reason is agent output: text only) and, when the owner must pick, its path buttons. */
function StepList({
  rows,
  employees,
  selected,
  onPick,
  run,
  names,
  busy,
  onPath,
}: {
  rows: StepRow[];
  employees: Employee[];
  selected: string | null;
  onPick: (nodeId: string) => void;
  run: WorkflowRun;
  names: Map<string, string>;
  busy: boolean;
  onPath: (nodeId: string, target: string | null) => void;
}) {
  return (
    <ol className="flex flex-col gap-1.5" aria-label="단계">
      {rows.map((r) => {
        const who = employees.find((e) => e.id === r.employeeId);
        const look = STEP_STATE[r.state];
        const picked = choicesAt(run, r.nodeId);
        const choosing = (run.choosing ?? []).find((c) => c.node === r.nodeId && c.by === "owner" && r.state === "pick");
        return (
          <li key={r.nodeId} className="flex flex-col gap-1">
            <button
              type="button"
              onClick={() => onPick(r.nodeId)}
              aria-pressed={selected === r.nodeId}
              className={`flex w-full items-center gap-2 rounded-2xl border-2 bg-white px-3 py-2 text-left text-sm transition hover:bg-[#fff8ef] ${
                selected === r.nodeId ? "border-brand" : "border-line"
              }`}
            >
              <span className="w-5 shrink-0 text-right font-display text-ink-soft">{r.n}.</span>
              {who ? <Avatar {...who} size={24} typing={r.state === "running"} raising={r.state === "asking"} /> : <span aria-hidden>👤</span>}
              <span className="min-w-0 flex-1 truncate font-display">{who?.name ?? "떠난 직원"}</span>
              {r.deliverable && <span className="rounded-full bg-[#fff1d6] px-2 text-[11px]" title="이 단계의 결과가 결과물이에요">🎁 결과물</span>}
              <span className={`shrink-0 text-xs ${look.cls}`}>{look.label}</span>
            </button>
            {picked.length > 0 && (
              <ul className="ml-7 flex flex-col gap-0.5 text-xs text-ink-soft" aria-label={`${r.n}번째 단계에서 고른 길`}>
                {picked.map((c, i) => (
                  <li key={`${c.at}-${i}`} className="break-words">
                    {choiceLine(c, names)}
                    {c.by === "app" && c.reason && <span>: {c.reason}</span>}
                  </li>
                ))}
              </ul>
            )}
            {choosing && (
              <div
                className="ml-7 flex flex-col gap-1.5 rounded-2xl border-2 border-[#ff8fb1] bg-[#fff5f8] p-2"
                role="group"
                aria-label={`${r.n}번째 단계 다음 길 고르기`}
              >
                <p className="text-sm">🙋 앱이 길을 고르지 못했어요. 결과를 보고 직접 골라 주세요.</p>
                <div className="flex flex-wrap gap-1.5">
                  {choosing.paths.map((p) => (
                    <button
                      key={`${p.source}>${p.target}`}
                      type="button"
                      className="btn btn-ghost !py-1 text-sm"
                      disabled={busy}
                      onClick={() => onPath(r.nodeId, p.target)}
                    >
                      {pathLabel(p, names, roundsOf(run, p))}
                    </button>
                  ))}
                  {choosing.can_go_on && (
                    <button type="button" className="btn btn-ghost !py-1 text-sm" disabled={busy} onClick={() => onPath(r.nodeId, null)}>
                      다시 하지 않고 넘어가기
                    </button>
                  )}
                </div>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** 🎁 결과물: the 결과물 step's result (agent output: plain text, markdown left as it is), 📋 복사, the 결과물 모양's
 * ways out (✏️ 글 고치기 on a blog post: the owner's version is then what all of these show and copy; 📝 블로그용 복사 · 📺 칸별 복사 · ⬇️ 파일), how it was used, 💬 이 결과로 레시피 고치기 (only while the
 * recipe is still there), and 📤 올리기 when its recipe goes somewhere. */
function DeliverableCard({
  run,
  detail,
  onChanged,
  onEdited,
  workflow,
  onFix,
}: {
  run: WorkflowRun;
  detail: RunDetail;
  onChanged: (r: WorkflowRun) => void;
  onEdited: (edited: EditedResult | null) => void;
  workflow: Workflow | null;
  onFix?: (workflowId: number, runId: number, words: string) => void;
}) {
  const edited = detail.edited ?? null;
  const text = shownText(deliverableText(run, detail.tasks), edited);
  const format = formatOf(workflow?.result_format);
  // ✏️ the edit it was opened over: a change from another window meanwhile is then refused, not overwritten
  const [editing, setEditing] = useState<UnsavedEdit | null>(() => readUnsaved(run, sessionStorage));
  const [wasEditing, setWasEditing] = useState(false); // the editor just closed: focus goes back to its button
  const editButton = useRef<HTMLButtonElement>(null);
  const [reverting, setReverting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fixing, setFixing] = useState(false);
  // the recipe must still be there (a deleted one's runs have workflow_id null)
  const canFix = onFix !== undefined && run.workflow_id !== null && workflow !== null && workflow.id === run.workflow_id;
  const missed = run.rating === "edited" || run.rating === "unused";

  function copy() {
    if (!text) return;
    const failed = () => setError("복사하지 못했어요. 글을 직접 골라 복사해 주세요.");
    // No clipboard API outside a secure context (e.g. http://<LAN-IP>): say so instead of throwing.
    copyText(text)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }, failed);
  }

  async function rate(key: (typeof RATINGS)[number]["key"]) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onChanged(await workflowApi.rate(run.id, nextRating(run.rating, key)));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(words: string | null, base: string | null) {
    onEdited((await workflowApi.editResult(run.id, words, base)).edited);
  }

  function closeEditor() {
    keepUnsaved(run, null, sessionStorage);
    setEditing(null);
    setWasEditing(true);
  }

  async function revert() {
    if (busy || !edited) return;
    setBusy(true);
    setError(null);
    try {
      await saveEdit(null, edited.edited_at);
      editButton.current?.focus();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setReverting(false);
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border-2 border-[#ffd59a] bg-white p-4 shadow-[0_3px_0_#f5d48a]" aria-label="결과물">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="font-display text-lg">🎁 결과물</h3>
        {edited && <span className="rounded-full bg-[#e9f8ef] px-2.5 py-0.5 text-xs">✏️ 고친 글</span>}
        <span className="ml-auto" />
        {!editing && edited && (
          <button type="button" className="btn btn-ghost !py-1 text-sm" disabled={busy} aria-expanded={reverting} onClick={() => setReverting((v) => !v)}>
            ↩ 원래 글로 되돌리기
          </button>
        )}
        {!editing && text && format === "blog" && (
          <button ref={editButton} type="button" className="btn btn-ghost !py-1 text-sm" autoFocus={wasEditing} onClick={() => {
              if (busy) return;
              setReverting(false);
              setError(null);
              setEditing({ words: text, from: text, base: edited?.edited_at ?? null });
            }}>
            ✏️ 글 고치기
          </button>
        )}
        {!editing && (
          <button type="button" className="btn btn-ghost !py-1 text-sm" disabled={!text} onClick={copy}>
            {copied ? "✓ 복사했어요" : "📋 복사"}
          </button>
        )}
      </div>
      {reverting && edited && !editing && (
        <p className="mb-2 flex flex-wrap items-center gap-2 rounded-xl bg-cream px-3 py-2 text-sm" role="alert">
          고친 글을 지우고 직원이 쓴 글로 돌아가요. 고친 글은 다시 볼 수 없어요.
          <button type="button" className="btn btn-danger !py-1 text-sm" disabled={busy} onClick={revert}>
            되돌리기
          </button>
          <button type="button" className="btn btn-ghost !py-1 text-sm" autoFocus disabled={busy} onClick={() => setReverting(false)}>
            아니요
          </button>
        </p>
      )}
      {text && editing ? (
        <ResultEditor
          text={editing.words}
          from={editing.from}
          onWords={(words) => keepUnsaved(run, words === editing.from ? null : { ...editing, words }, sessionStorage)}
          onSave={async (words) => {
            await saveEdit(words, editing.base);
            closeEditor();
          }}
          onClose={closeEditor}
        />
      ) : text ? (
        <pre className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-[#fffaf3] p-3 font-sans text-sm leading-relaxed">
          {text}
        </pre>
      ) : (
        <p className="rounded-xl bg-cream px-3 py-2 text-sm text-ink-soft">
          {run.states[runDeliverable(run) ?? ""] === "passed"
            ? "➖ 결과물 단계는 이번에 고른 길에 없어서 안 갔어요. 단계를 눌러 각자의 결과를 볼 수 있어요."
            : "결과물 단계의 글이 비어 있어요. 단계를 눌러 각자의 결과를 볼 수 있어요."}
        </p>
      )}
      {text && !editing && (
        <ResultTools
          text={text}
          format={format}
          title={run.title}
          date={new Date(run.created_at)}
          run={run.id}
        />
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="결과물 평가">
        <span className="text-sm text-ink-soft">이 결과물, 어땠어요?</span>
        {RATINGS.map((r) => (
          <button
            key={r.key}
            type="button"
            disabled={busy}
            aria-pressed={run.rating === r.key}
            onClick={() => rate(r.key)}
            className={`rounded-full border-2 px-3 py-1 text-sm transition hover:-translate-y-0.5 ${
              run.rating === r.key ? "border-brand bg-[#fff1ec] font-display" : "border-line bg-white"
            }`}
          >
            {r.emoji} {r.label}
          </button>
        ))}
      </div>
      {canFix &&
        (fixing ? (
          <FixForm
            runId={run.id}
            onCancel={() => setFixing(false)}
            onGo={(words) => onFix(run.workflow_id!, run.id, words)}
          />
        ) : (
          <div
            className={`mt-2 flex flex-wrap items-center gap-2 ${missed ? "rounded-xl bg-[#f6f2ff] px-3 py-2" : ""}`}
          >
            {missed && <span className="text-sm">💬 무엇이 아쉬웠는지 말해 주면 레시피를 고쳐 드려요.</span>}
            <button
              type="button"
              className={`btn !py-1 text-sm ${missed ? "btn-primary" : "btn-ghost"}`}
              title="이 실행의 결과를 AI에게 보여 주고 레시피 지시를 고쳐요. 💾 저장해야 반영돼요."
              onClick={() => setFixing(true)}
            >
              💬 이 결과로 레시피 고치기
            </button>
          </div>
        ))}
      {error && <p className="mt-2 text-sm text-[#d14b4b]">{error}</p>}
      {edited && workflow?.publish_to && workflow.publish_stage !== "ready" && (
        <p className="mt-2 text-xs text-ink-soft">📤 올리기에는 고친 글이 아니라 직원이 쓴 원래 글이 들어가요. 미리 보기에서 확인해 주세요.</p>
      )}
      <RunPublishing run={run} workflow={workflow} />
    </section>
  );
}

/** 💬 "무엇이 아쉬웠어요?" in one line, then the recipe's editor opens and 💬 고치기 starts with it. */
function FixForm({ runId, onGo, onCancel }: { runId: number; onGo: (words: string) => void; onCancel: () => void }) {
  const [words, setWords] = useState("");
  const why = askProblem(words);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (why) return;
    onGo(words.trim());
  }

  return (
    <form className="mt-2 flex flex-col gap-2 rounded-xl border-2 border-[#c9b8ff] bg-[#f6f2ff] p-3" onSubmit={submit}>
      <label className="flex flex-col gap-1">
        <span className="font-display text-sm">💬 무엇이 아쉬웠어요?</span>
        <input
          className="input !py-1 text-sm"
          autoFocus
          maxLength={MAX_ASK}
          placeholder="예: 글이 너무 길고, 사진 넣을 자리를 안 알려 줬어요"
          value={words}
          onChange={(e) => setWords(e.target.value)}
        />
      </label>
      <p className="text-xs text-ink-soft">
        레시피 편집기가 열리고, AI가 #{runId} 실행 결과와 이 말을 보고 지시를 고쳐요. 바뀐 단계를 읽어 보고 💾 저장해야
        반영돼요. claude 사용량이 조금 들어요. ({words.trim().length}/{MAX_ASK})
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn btn-ghost !py-1 text-sm" onClick={onCancel}>
          취소
        </button>
        <button type="submit" className="btn btn-primary !py-1 text-sm" disabled={why !== null} title={why ?? undefined}>
          💬 레시피 고치러 가기
        </button>
      </div>
    </form>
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

/** 💰 what this run used so far: its steps, 🔀 path picks and the final report. */
function RunUsageBadge({ runId, status }: { runId: number; status: string }) {
  const usage = useRunUsage(runId, status);
  if (!usage || usage.totals.count === 0) return null;
  return (
    <span
      className="rounded-full bg-[#fff6e8] px-2.5 py-0.5 text-sm"
      title={`${runParts(usage.by_kind)} · API 요금 기준 어림값(구독은 따로 청구되지 않아요)`}
    >
      💰 이번 실행 {pair(usage.totals)}
    </span>
  );
}
