"use client";

import { useRef, useState } from "react";
import { Avatar, type Employee } from "@/features/staff";
import { workflowApi } from "../api";
import { freeSpot } from "../model/geometry";
import {
  MAX_NODES,
  MAX_TITLE,
  addNode,
  blanksOf,
  cannotConnect,
  connect,
  disconnect,
  draftOf,
  emptyDraft,
  moveNode,
  problems as problemsOf,
  removeNode,
} from "../model/graph";
import { publishProblem } from "../model/publish";
import { MAX_ABOUT, MAX_EXAMPLE, MAX_HINT, guideOf, recipeBody } from "../model/recipe";
import { chainOf, orderOf } from "../model/steps";
import type { Schedule, Workflow, WorkflowDraft, WorkflowRun } from "../types";
import { NodeInspector } from "./NodeInspector";
import { PublishSettings } from "./Publish";
import { RunDialog } from "./RunDialog";
import { ScheduleDialog } from "./ScheduleDialog";
import { StepList } from "./StepList";
import { EMPLOYEE_DRAG, type Selection, WorkflowCanvas } from "./WorkflowCanvas";

/** Unsaved changes, and the version they were made on (null: a new workflow). */
type Edits = { draft: WorkflowDraft; base: number | null };

/** 📋 step cards (the default) or the 🧩 picture (고급: branches and joins). */
type Mode = "list" | "picture";

/** Edit one recipe: 📋 step cards or the 🧩 picture, the recipe card's look, 💾 save, ▶ run, 🗑️ delete. */
export function WorkflowEditor({
  officeId,
  workflow,
  employees,
  onSaved,
  onRemoved,
  onStarted,
  onDirty,
  schedules = [],
  onScheduleSaved,
  onScheduleRemoved,
  onOpenRun,
  showSchedules = false,
  initial,
  advice = "",
}: {
  officeId: number;
  /** null: a new one. */
  workflow: Workflow | null;
  employees: Employee[];
  onSaved: (w: Workflow) => void;
  onRemoved: (id: number) => void;
  onStarted: (run: WorkflowRun) => void;
  /** Whether there are unsaved changes (the studio asks before leaving them). */
  onDirty?: (dirty: boolean) => void;
  /** ⏰ this workflow's schedules. */
  schedules?: Schedule[];
  onScheduleSaved?: (s: Schedule) => void;
  onScheduleRemoved?: (id: number) => void;
  onOpenRun?: (runId: number) => void;
  /** Open the ⏰ window right away (came here from the office's board). */
  showSchedules?: boolean;
  /** A new workflow's starting picture: a ✨ AI draft (unsaved; the owner reads and changes it, then saves). */
  initial?: WorkflowDraft;
  /** The draft's advice (agent output: text only). */
  advice?: string;
}) {
  // what is on screen: the saved picture, or the owner's changes on top of it
  const [edits, setEdits] = useState<Edits | null>(null);
  const [selected, setSelected] = useState<Selection>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [running, setRunning] = useState(false);
  const [scheduling, setScheduling] = useState(showSchedules && workflow !== null);
  // new recipes and ✨ drafts open as a list; a saved one too unless it has branches
  const [mode, setMode] = useState<Mode>(() =>
    workflow === null || chainOf(workflow.nodes, workflow.edges) !== null ? "list" : "picture",
  );
  const sending = useRef(false);

  const latest = useRef<Edits | null>(null); // the newest edits, set in event handlers (read after awaits)
  const draft = edits?.draft ?? (workflow ? draftOf(workflow) : (initial ?? emptyDraft()));
  const dirty = edits !== null || workflow === null;
  const stale = workflow !== null && edits !== null && edits.base !== workflow.version;
  const memberIds = employees.map((e) => e.id);
  const issues = problemsOf(draft, memberIds);
  const blanks = blanksOf(draft);
  const cannotSave = issues.save[0] ?? publishProblem(draft) ?? undefined;

  function change(next: WorkflowDraft) {
    const e = { draft: next, base: edits?.base ?? workflow?.version ?? null };
    latest.current = e;
    setEdits(e);
    setNote(null);
    onDirty?.(true);
  }

  function place(employeeId: number, x?: number, y?: number) {
    if (draft.nodes.length >= MAX_NODES) return setNote(`노드는 ${MAX_NODES}개까지예요.`);
    const spot = x === undefined || y === undefined ? freeSpot(draft.nodes) : { x, y };
    const next = addNode(draft, employeeId, spot.x, spot.y);
    change(next);
    setSelected({ kind: "node", id: next.nodes[next.nodes.length - 1].id });
  }

  function link(source: string, target: string) {
    const why = cannotConnect(draft, source, target);
    if (why) return setNote(why);
    change(connect(draft, source, target));
  }

  async function act(work: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setNote(null);
    try {
      await work();
    } catch (err) {
      setNote((err as Error).message);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const save = () =>
    act(async () => {
      const sent = edits;
      const body = recipeBody(draft);
      const saved = workflow
        ? await workflowApi.update(workflow.id, edits?.base ?? workflow.version, body)
        : await workflowApi.create(officeId, body);
      // changes made while it was saving stay, now on top of the saved version
      const kept = latest.current !== sent && latest.current !== null;
      latest.current = kept && latest.current ? { ...latest.current, base: saved.version } : null;
      setEdits(latest.current);
      onDirty?.(kept);
      onSaved(saved);
      setNote("💾 저장했어요.");
    });

  /** 🤖 자동 끄기: right away when nothing is unsaved, else as part of the next 💾 저장. */
  const autoOff = () => {
    if (!workflow) return;
    if (edits !== null) return change({ ...draft, publish_stage: "confirm" });
    act(async () => {
      onSaved(await workflowApi.autoPublish(workflow.id, false));
      setNote("🤖 자동 올리기를 껐어요. 이제 확인 후 올려요.");
    });
  };

  const remove = () =>
    act(async () => {
      if (!workflow) return;
      await workflowApi.remove(workflow.id);
      onRemoved(workflow.id);
    });

  async function start(inputs: Record<string, string>) {
    if (!workflow) return;
    const run = await workflowApi.start(workflow.id, inputs);
    setRunning(false);
    onStarted(run);
  }

  const node = selected?.kind === "node" && draft.nodes.some((n) => n.id === selected.id) ? selected.id : null;
  const cannotRun = dirty ? "먼저 💾 저장해 주세요." : issues.run[0] ?? null;

  const nameOf = (id: number | null) => employees.find((e) => e.id === id)?.name ?? "직원 없음";
  const order = orderOf(draft.nodes, draft.edges);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-display text-sm text-ink-soft">📋 레시피 고치기</p>
        <div className="ml-auto flex gap-1 rounded-full bg-white p-1 shadow-sm" role="group" aria-label="보기">
          {(
            [
              ["list", "📋 목록", "단계를 위에서 아래로 놓고 고쳐요"],
              ["picture", "🧩 그림(고급)", "갈래·합치기를 화살표로 그려요"],
            ] as const
          ).map(([m, label, hint]) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              title={hint}
              className={`rounded-full px-3 py-1 text-sm ${mode === m ? "bg-brand font-display text-white" : "text-ink-soft hover:bg-[#fff4ea]"}`}
              onClick={() => setMode(m)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {initial && workflow === null && (
        <div className="rounded-2xl border-2 border-dashed border-[#c9b8ff] bg-[#f6f2ff] px-3 py-2 text-sm" role="note">
          <p>✨ AI 초안이에요. 노드마다 지시를 읽어 보고 고친 뒤 💾 저장해 주세요. 저장하기 전에는 아무것도 실행되지 않아요.</p>
          {advice && <p className="mt-1 text-ink-soft">💡 {advice}</p>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="input min-w-[220px] flex-1 font-display text-lg"
          placeholder="레시피 이름 (예: 주간 보고서 만들기)"
          aria-label="레시피 이름"
          maxLength={MAX_TITLE}
          value={draft.title}
          onChange={(e) => change({ ...draft, title: e.target.value })}
        />
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy || !dirty || cannotSave !== undefined}
          title={cannotSave}
          onClick={save}
        >
          💾 저장
        </button>
        {workflow && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || cannotRun !== null}
            title={cannotRun ?? (blanks.length ? `칸 ${blanks.join(", ")}을(를) 채우고 돌려요` : "지금 돌려요")}
            onClick={() => (blanks.length ? setRunning(true) : act(() => start({})))}
          >
            ▶ 돌리기
          </button>
        )}
        {workflow && (
          <button
            type="button"
            className="btn btn-ghost"
            title="정한 요일·시각에 자동으로 실행해요"
            onClick={() => setScheduling(true)}
          >
            ⏰ 예약{schedules.length > 0 && ` ${schedules.filter((s) => s.enabled).length}/${schedules.length}`}
          </button>
        )}
        {workflow &&
          (deleting ? (
            <span className="flex items-center gap-1 text-sm">
              정말 지울까요?
              <button type="button" className="btn btn-danger !py-1" disabled={busy} onClick={remove}>
                지우기
              </button>
              <button type="button" className="btn btn-ghost !py-1" onClick={() => setDeleting(false)}>
                아니요
              </button>
            </span>
          ) : (
            <button type="button" className="btn btn-ghost" onClick={() => setDeleting(true)} title="실행 기록은 남아요">
              🗑️
            </button>
          ))}
      </div>

      {stale && (
        <p className="rounded-2xl bg-[#fff3d6] px-3 py-2 text-sm">
          다른 곳에서 이 레시피가 바뀌었어요. 저장하면 거절돼요.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => {
              latest.current = null;
              setEdits(null);
              onDirty?.(false);
            }}
          >
            바뀐 것으로 다시 불러오기
          </button>
        </p>
      )}
      {(note || cannotSave || (!dirty && issues.run.length > 0)) && (
        <p className="text-sm text-ink-soft" role="status">
          {note ?? cannotSave ?? `실행하려면: ${issues.run.join(" ")}`}
        </p>
      )}

      <details className="rounded-2xl bg-white px-3 py-2 shadow-sm">
        <summary className="cursor-pointer font-display text-sm">
          📋 레시피 카드 <span className="text-xs text-ink-soft">— 한 줄 설명 · 칸 안내 · 결과물 · 📤 발행</span>
        </summary>
        <div className="mt-2 grid gap-3 md:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="label">한 줄 설명</span>
            <input
              className="input !py-1 text-sm"
              maxLength={MAX_ABOUT}
              placeholder="예: 주제 하나로 영상 기획부터 대본까지"
              value={draft.about ?? ""}
              onChange={(e) => change({ ...draft, about: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">결과물로 보여 줄 단계</span>
            <select
              className="input !py-1 text-sm"
              value={draft.deliverable && draft.nodes.some((n) => n.id === draft.deliverable) ? draft.deliverable : ""}
              onChange={(e) => change({ ...draft, deliverable: e.target.value || null })}
            >
              <option value="">마지막 단계</option>
              {order.map((id, i) => {
                const n = draft.nodes.find((x) => x.id === id)!;
                return (
                  <option key={id} value={id}>
                    {i + 1}. {nameOf(n.employee_id)} — {n.prompt.slice(0, 24) || "(할 일 없음)"}
                  </option>
                );
              })}
            </select>
          </label>
          {blanks.length === 0 ? (
            <p className="text-xs text-ink-soft md:col-span-2">
              지시에 <code className="rounded bg-cream px-1">{"{주제}"}</code>처럼 칸을 넣으면 돌릴 때마다 채울 수 있어요. 칸마다 안내와 예시를 여기서 적어요.
            </p>
          ) : (
            blanks.map((b) => {
              const g = guideOf(draft.fields, b);
              const put = (patch: Partial<typeof g>) =>
                change({ ...draft, fields: { ...(draft.fields ?? {}), [b]: { ...g, ...patch } } });
              return (
                <div key={b} className="flex flex-col gap-1 md:col-span-2">
                  <span className="label">채울 칸 {`{${b}}`}</span>
                  <div className="flex flex-wrap gap-2">
                    <input
                      className="input !w-auto min-w-0 flex-1 !py-1 text-sm"
                      maxLength={MAX_HINT}
                      placeholder="안내 (예: 어떤 영상인가요?)"
                      aria-label={`${b} 안내`}
                      value={g.hint}
                      onChange={(e) => put({ hint: e.target.value })}
                    />
                    <input
                      className="input !w-auto min-w-0 flex-1 !py-1 text-sm"
                      maxLength={MAX_EXAMPLE}
                      placeholder="예시 (예: 초보 캠핑 장비 5가지)"
                      aria-label={`${b} 예시`}
                      value={g.example}
                      onChange={(e) => put({ example: e.target.value })}
                    />
                  </div>
                </div>
              );
            })
          )}
          <PublishSettings
            draft={draft}
            blanks={blanks}
            onChange={change}
            onAutoOff={autoOff}
            busy={busy}
            offReason={workflow?.auto_off_reason ?? ""}
          />
        </div>
      </details>

      {mode === "list" && (
        <div className="min-h-0 flex-1 overflow-y-auto pb-2">
          <StepList draft={draft} employees={employees} problems={issues.nodes} onChange={(next) => change(next)} />
        </div>
      )}

      {mode === "picture" && (
        <>
          <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-white px-3 py-2 shadow-sm">
            <span className="text-xs text-ink-soft">직원을 캔버스로 끌어다 놓거나 ＋</span>
            {employees.map((e) => (
              <span
                key={e.id}
                draggable
                onDragStart={(ev) => {
                  ev.dataTransfer.setData(EMPLOYEE_DRAG, String(e.id));
                  ev.dataTransfer.effectAllowed = "copy";
                }}
                className="flex cursor-grab items-center gap-1 rounded-full border-2 border-line bg-[#fffaf3] py-0.5 pl-1 pr-1 text-sm active:cursor-grabbing"
              >
                <Avatar {...e} size={20} />
                {e.name}
                <button
                  type="button"
                  className="rounded-full px-1.5 text-brand hover:bg-[#ffeee6]"
                  aria-label={`${e.name} 노드 더하기`}
                  disabled={draft.nodes.length >= MAX_NODES}
                  onClick={() => place(e.id)}
                >
                  ＋
                </button>
              </span>
            ))}
            {employees.length === 0 && <span className="text-sm text-ink-soft">사무실에 직원이 없어요. 먼저 채용해 주세요.</span>}
            <span className="ml-auto text-xs text-ink-soft">
              노드 {draft.nodes.length}/{MAX_NODES}
            </span>
          </div>

          <div className={`grid min-h-0 flex-1 gap-3 ${node ? "lg:grid-cols-[1fr_320px]" : ""}`}>
            <div className="min-h-[420px] min-w-0">
              <WorkflowCanvas
                nodes={draft.nodes}
                edges={draft.edges}
                employees={employees}
                selected={selected}
                onSelect={setSelected}
                editable
                onMove={(id, x, y) => change(moveNode(draft, id, x, y))}
                onConnect={link}
                onDisconnect={(s, t) => change(disconnect(draft, s, t))}
                onRemove={(id) => {
                  change(removeNode(draft, id));
                  setSelected(null);
                }}
                onDropEmployee={place}
                problems={issues.nodes}
              />
            </div>
            {node && (
              <aside className="card overflow-y-auto p-4">
                <NodeInspector
                  key={node}
                  draft={draft}
                  nodeId={node}
                  employees={employees}
                  problems={issues.nodes[node] ?? []}
                  onChange={change}
                  onDone={() => setSelected(null)}
                />
              </aside>
            )}
          </div>
        </>
      )}

      {scheduling && workflow && (
        <ScheduleDialog
          workflow={workflow}
          schedules={schedules}
          unsaved={edits !== null}
          onSaved={(s) => onScheduleSaved?.(s)}
          onRemoved={(id) => onScheduleRemoved?.(id)}
          onOpenRun={onOpenRun}
          onClose={() => setScheduling(false)}
        />
      )}
      {running && workflow && (
        <RunDialog title={workflow.title} blanks={blanks} fields={workflow.fields} onRun={start} onClose={() => setRunning(false)} />
      )}
    </div>
  );
}
