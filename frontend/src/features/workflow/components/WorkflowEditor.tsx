"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Avatar, type Employee } from "@/features/staff";
import { workflowApi } from "../api";
import { useGrantKinds } from "../hooks/useGrantKinds";
import { useReadiness } from "../hooks/useReadiness";
import { useWorkflowDraft } from "../hooks/useWorkflowDraft";
import { type LookPart, type RecipeDiff, currentOf, diffRecipe, revised, touchLook, touchStep } from "../model/aiDraft";
import { becauseLines, longNote } from "../model/askFirst";
import { SKIPPABLE_RESULT, ancestors, edgeKey, edgeProblems, mayBeSkipped, sameEdge } from "../model/branch";
import { RESULT_FORMATS, formatOf } from "../model/exportResult";
import { freeSpot } from "../model/geometry";
import {
  MAX_LONG_VALUE,
  MAX_NODES,
  MAX_TITLE,
  addNode,
  blanksOf,
  cannotConnect,
  cannotGoBack,
  connect,
  disconnect,
  draftOf,
  emptyDraft,
  moveNode,
  problems as problemsOf,
  removeNode,
} from "../model/graph";
import { GRANTS_CLEARED, clearMovedGrants, reassigned } from "../model/grants";
import { publishProblem } from "../model/publish";
import { MAX_ABOUT, MAX_EXAMPLE, MAX_HINT, guideOf, recipeBody, withLong } from "../model/recipe";
import { chainOf, orderOf } from "../model/steps";
import type { Because, GivenAnswer, RunLook, Schedule, Workflow, WorkflowDraft, WorkflowEdge, WorkflowRun } from "../types";
import { EdgeInspector } from "./EdgeInspector";
import { NodeInspector } from "./NodeInspector";
import { PublishSettings } from "./Publish";
import { RecipeExportDialog } from "./RecipeExportDialog";
import { autoPickOf } from "../model/runAlerts";
import { RunDialog } from "./RunDialog";
import { StartOther } from "./StartOther";
import { ScheduleDialog } from "./ScheduleDialog";
import { StepList } from "./StepList";
import { TalkBar } from "./TalkBar";
import { EMPLOYEE_DRAG, type Selection, WorkflowCanvas } from "./WorkflowCanvas";

/** Unsaved changes, and the version they were made on (null: a new workflow). */
type Edits = { draft: WorkflowDraft; base: number | null };

/** 📋 step cards (the default) or the 🧩 picture (고급: branches and joins). */
type Mode = "list" | "picture";

/** 💬 what the AI said about its last change (agent output: text only), and the run it looked at (null: none). */
type Said = { changes: string[]; advice: string; run: number | null };
const SAID_NOTHING: Said = { changes: [], advice: "", run: null };

/** 💬 the editor just before one 말로 고치기 (↩ goes back to it). */
type Before = { edits: Edits | null; marks: RecipeDiff | null; said: Said; cleared: string[] };

/** 🙋 what the owner answered before ✨ drafted, and what the draft did with it (agent output: text only). */
export type AskedFirst = { answers: GivenAnswer[]; because: Because[]; longAsked: boolean };

/** Which mark the owner's own change clears. */
type Touch = { step: string } | { look: LookPart };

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
  fromFile = false,
  advice = "",
  asked,
  fix,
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
  /** 📦 `initial` came from a file, not from ✨. */
  fromFile?: boolean;
  /** The draft's advice (agent output: text only). */
  advice?: string;
  /** 🙋 the answers the draft was made from. */
  asked?: AskedFirst;
  /** 💬 결과로 고치기 (a saved recipe only): ask right away with the owner's words, looking at that finished run. */
  fix?: { runId: number; words: string };
}) {
  // what is on screen: the saved picture, or the owner's changes on top of it
  const [edits, setEdits] = useState<Edits | null>(null);
  const [selected, setSelected] = useState<Selection>(null);
  // ↩ an arrow drawn back to an earlier step: on the canvas (in red) until its condition is written, then it is made
  const [pending, setPending] = useState<{ source: string; target: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [running, setRunning] = useState(false);
  const [exporting, setExporting] = useState(false); // 📦 내보내기
  const [scheduling, setScheduling] = useState(showSchedules && workflow !== null);
  // new recipes and ✨ drafts open as a list; a saved one too unless it has branches
  const [mode, setMode] = useState<Mode>(() =>
    // a file's recipe may have branches too: it opens like a saved one
    chainOf((workflow ?? initial)?.nodes ?? [], (workflow ?? initial)?.edges ?? []) !== null || (workflow === null && !fromFile)
      ? "list"
      : "picture",
  );
  const sending = useRef(false);
  // 💬 말로 고치기: while it works the editor is locked; after, the app's marks and the ↩ stack (gone on 💾 저장)
  const talk = useWorkflowDraft(officeId);
  const [marks, setMarks] = useState<RecipeDiff | null>(null);
  const [said, setSaid] = useState<Said>(SAID_NOTHING);
  const [befores, setBefores] = useState<Before[]>([]);
  // 💬 결과로 고치기: the run every ask also looks at until the owner takes it off; the words wait in the bar until the
  // first ask is answered (they stay there if it couldn't go or failed)
  const [look, setLook] = useState<RunLook | null>(() => (fix && workflow ? { workflowId: workflow.id, runId: fix.runId } : null));
  const [prefill, setPrefill] = useState(fix?.words ?? "");
  // 🔑 the app's bundles, what this recipe's runs asked (offered in ＋ 허락 더하기), and the steps whose grants went
  // because their employee changed (until 💾 저장)
  const { kinds, error: kindsError } = useGrantKinds();
  const { readiness } = useReadiness(workflow?.id ?? null, workflow?.version ?? 0);
  const [cleared, setCleared] = useState<string[]>([]);

  const latest = useRef<Edits | null>(null); // the newest edits, set in event handlers (read after awaits)
  const draft = edits?.draft ?? (workflow ? draftOf(workflow) : (initial ?? emptyDraft()));
  const dirty = edits !== null || workflow === null;
  const stale = workflow !== null && edits !== null && edits.base !== workflow.version;
  const memberIds = employees.map((e) => e.id);
  const issues = problemsOf(draft, memberIds);
  const blanks = blanksOf(draft);
  const cannotSave = issues.save[0] ?? publishProblem(draft) ?? undefined;

  function put(next: WorkflowDraft) {
    const e = { draft: next, base: edits?.base ?? workflow?.version ?? null };
    latest.current = e;
    setEdits(e);
    setNote(null);
    onDirty?.(true);
  }

  /** The owner's own change (ignored while 💬 works): the mark on what they touched goes. A step given to another
   * employee loses its 🔑 grants (they never pass to someone else). */
  function change(next: WorkflowDraft, touched?: Touch) {
    if (talk.busy) return;
    const fixed = clearMovedGrants(draft, next);
    put(fixed.draft);
    if (fixed.cleared.length) {
      setCleared((list) => [...new Set([...list, ...fixed.cleared])]);
      setNote(GRANTS_CLEARED);
    }
    if (marks && touched) setMarks("step" in touched ? touchStep(marks, touched.step) : touchLook(marks, touched.look));
  }

  function forgetTalk() {
    setMarks(null);
    setSaid(SAID_NOTHING);
    setBefores([]);
    setCleared([]);
  }

  /** 💬 고쳐 주세요: the recipe on screen as it is (saved or not) goes; the answer replaces its picture and look. */
  async function ask(words: string): Promise<boolean> {
    const before = draft;
    setPending(null); // a ↩ still waiting for its condition is not part of what goes
    const back: Before = { edits, marks, said, cleared };
    const from = look ?? undefined;
    const answer = await talk.revise(words, currentOf(before), from);
    if (!answer) return false;
    const after = revised(before, answer);
    put(after);
    const lost = reassigned(before, after);
    if (lost.length) {
      setCleared((list) => [...new Set([...list, ...lost])]);
      setNote(GRANTS_CLEARED);
    }
    setMarks(diffRecipe(before, after));
    setSaid({ changes: answer.changes ?? [], advice: answer.advice ?? "", run: from?.runId ?? null });
    setBefores((list) => [...list, back]);
    return true;
  }

  /** ↩ 고치기 전으로: one 💬 change back per press. */
  function undo() {
    const back = befores.at(-1);
    if (!back || talk.busy || busy) return; // not while saving: the save would take the old picture as new edits
    setBefores(befores.slice(0, -1));
    setPending(null);
    latest.current = back.edits;
    setEdits(back.edits);
    setMarks(back.marks);
    setSaid(back.said);
    setCleared(back.cleared); // the steps whose grants went are back as they were
    setNote(null);
    onDirty?.(back.edits !== null || (workflow === null && initial !== undefined));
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
    if (!why) return change(connect(draft, source, target));
    const back = cannotGoBack(draft, source, target);
    if (back !== null) return setNote(ancestors(draft.edges, source).has(target) ? back : why);
    setPending({ source, target });
    setSelected({ kind: "edge", source, target });
    setNote("↩ 앞 단계로 돌아가는 화살표예요. 오른쪽에 언제 다시 할지 조건을 적어 주세요.");
  }

  /** Picking something else forgets a ↩ arrow still waiting for its condition. */
  function select(s: Selection) {
    setSelected(s);
    if (pending && !(s?.kind === "edge" && s.source === pending.source && s.target === pending.target)) setPending(null);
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
      forgetTalk();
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

  const auto = autoPickOf(draft.nodes);

  async function start(inputs: Record<string, string>, autoPick?: boolean) {
    if (!workflow) return;
    const run = await workflowApi.start(workflow.id, inputs, autoPick);
    setRunning(false);
    onStarted(run);
  }

  const node = selected?.kind === "node" && draft.nodes.some((n) => n.id === selected.id) ? selected.id : null;
  const pendingEdge: WorkflowEdge | null =
    pending && !draft.edges.some((e) => sameEdge(e, pending.source, pending.target))
      ? { ...pending, when: "", otherwise: false, again: true }
      : null;
  const shown = pendingEdge ? [...draft.edges, pendingEdge] : draft.edges;
  const arrowProblems = edgeProblems({ edges: shown });
  const edge =
    selected?.kind === "edge" ? (shown.find((e) => sameEdge(e, selected.source, selected.target)) ?? null) : null;
  const cannotRun = dirty ? "먼저 💾 저장해 주세요." : issues.run[0] ?? null;

  const talkBlocked =
    employees.length === 0
      ? "먼저 직원을 채용해 주세요."
      : draft.nodes.length === 0
        ? "단계를 하나 넣거나 ＋ 새 레시피에서 ✨ 말로 짜면, 그다음부터 말로 고칠 수 있어요."
        : busy
          ? "잠깐만요, 하던 일이 끝나면 고칠 수 있어요."
          : issues.save[0]
            ? `먼저 고쳐 주세요: ${issues.save[0]}`
            : null;

  /** 💬 결과로 고치기 asks once, as the editor opens (unless asking can't start: the words then wait in the bar). */
  const askOnOpen = useEffectEvent(() => {
    if (!fix || !look || talkBlocked) return;
    ask(fix.words).then((ok) => {
      if (ok) setPrefill("");
    });
  });
  useEffect(() => {
    // a tick later: a remount right away (React's dev double mount) clears it, so only one ask goes
    const t = setTimeout(askOnOpen, 0);
    return () => clearTimeout(t);
  }, []);

  const nameOf = (id: number | null) => employees.find((e) => e.id === id)?.name ?? "직원 없음";
  const order = orderOf(draft.nodes, draft.edges);
  const resultStep = draft.deliverable && draft.nodes.some((n) => n.id === draft.deliverable) ? draft.deliverable : (order.at(-1) ?? null);
  const skippable = mayBeSkipped(draft.nodes, draft.edges, resultStep);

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
              onClick={() => {
                setMode(m);
                setPending(null);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {initial && workflow === null && (
        <div className="rounded-2xl border-2 border-dashed border-[#c9b8ff] bg-[#f6f2ff] px-3 py-2 text-sm" role="note">
          <p>
            {fromFile ? "📦 파일에서 가져온 레시피예요." : "✨ AI 초안이에요."} 단계를 읽어 보고 고친 뒤 💾 저장해 주세요. 저장하기 전에는
            아무것도 실행되지 않아요.
          </p>
          {advice && <p className="mt-1 text-ink-soft">💡 {advice}</p>}
          {asked && <Reflected asked={asked} drafted={initial} draft={draft} employees={employees} />}
        </div>
      )}
      <TalkBar
        key={prefill ? "prefill" : "talk"}
        initialWords={prefill}
        fromRun={look?.runId ?? null}
        onDropRun={() => setLook(null)}
        lookedAt={said.run}
        busy={talk.busy}
        error={talk.error}
        blocked={talkBlocked}
        onAsk={ask}
        onStop={talk.stop}
        changes={said.changes}
        advice={said.advice}
        undoable={busy ? 0 : befores.length}
        onUndo={undo}
      />
      <fieldset disabled={talk.busy} className={`flex min-h-0 min-w-0 flex-1 flex-col gap-3 ${talk.busy ? "opacity-60" : ""}`}>
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="input min-w-[220px] flex-1 font-display text-lg"
            placeholder="레시피 이름 (예: 주간 보고서 만들기)"
            aria-label="레시피 이름"
            maxLength={MAX_TITLE}
            value={draft.title}
            onChange={(e) => change({ ...draft, title: e.target.value }, { look: "title" })}
          />
          {marks?.look.includes("title") && <Changed />}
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
          {workflow && auto !== null && blanks.length === 0 && (
            <StartOther auto={auto} disabled={busy || cannotRun !== null} onStart={() => act(() => start({}, !auto))} />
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
          {workflow && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={dirty}
              title={dirty ? "먼저 💾 저장해 주세요." : "이 레시피를 파일로 저장해요"}
              onClick={() => setExporting(true)}
            >
              📦 내보내기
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
                forgetTalk();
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
        {skippable && (
          <p className="rounded-2xl bg-[#fff3d6] px-3 py-2 text-sm" role="note">
            🔀 {SKIPPABLE_RESULT} 📋 레시피 카드에서 결과물 단계를 갈림길 앞이나 길이 다시 합쳐진 뒤 단계로 골라 주세요.
          </p>
        )}

        <details className="rounded-2xl bg-white px-3 py-2 shadow-sm">
          <summary className="cursor-pointer font-display text-sm">
            📋 레시피 카드 <span className="text-xs text-ink-soft">— 한 줄 설명 · 칸 안내 · 결과물 · 결과물 모양 · 📤 발행</span>
            {marks?.look.some((p) => p !== "title") && <span className="ml-2 text-xs text-[#6b4fd8]">✏️ 바뀐 칸이 있어요</span>}
          </summary>
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="label">한 줄 설명{marks?.look.includes("about") && <Changed />}</span>
              <input
                className="input !py-1 text-sm"
                maxLength={MAX_ABOUT}
                placeholder="예: 주제 하나로 영상 기획부터 대본까지"
                value={draft.about ?? ""}
                onChange={(e) => change({ ...draft, about: e.target.value }, { look: "about" })}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">결과물로 보여 줄 단계{marks?.look.includes("deliverable") && <Changed />}</span>
              <select
                className="input !py-1 text-sm"
                value={draft.deliverable && draft.nodes.some((n) => n.id === draft.deliverable) ? draft.deliverable : ""}
                onChange={(e) => change({ ...draft, deliverable: e.target.value || null }, { look: "deliverable" })}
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
                  change({ ...draft, fields: { ...(draft.fields ?? {}), [b]: { ...g, ...patch } } }, { look: "fields" });
                return (
                  <div key={b} className="flex flex-col gap-1 md:col-span-2">
                    <span className="label">
                      채울 칸 {`{${b}}`}
                      {marks?.look.includes("fields") && <Changed />}
                    </span>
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
                      <label
                        className="flex items-center gap-1 text-xs text-ink-soft"
                        title={`붙여넣은 긴 글을 ${MAX_LONG_VALUE.toLocaleString()}자까지 받아요. 지시가 아니라 참고 자료로 직원에게 줘요. 레시피에 하나만 둘 수 있어요.`}
                      >
                        <input
                          type="checkbox"
                          checked={!!g.long}
                          onChange={(e) => change({ ...draft, fields: withLong(draft.fields, b, e.target.checked) }, { look: "fields" })}
                        />
                        📄 긴 칸
                      </label>
                    </div>
                  </div>
                );
              })
            )}
            <label className="flex flex-col gap-1">
              <span className="label">결과물 모양</span>
              <select
                className="input !py-1 text-sm"
                value={formatOf(draft.result_format)}
                title="실행이 끝나면 🎁 결과물 카드에 이 모양에 맞는 복사 버튼이 생겨요"
                onChange={(e) => change({ ...draft, result_format: formatOf(e.target.value) })}
              >
                {RESULT_FORMATS.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
              <span className="text-xs text-ink-soft">
                {formatOf(draft.result_format) === "blog"
                  ? "📝 블로그용 복사: 제목·굵게·목록을 살려 붙여넣어요."
                  : formatOf(draft.result_format) === "youtube"
                    ? "📺 제목·설명·태그를 칸별로 복사해요. 결과물 단계 지시에 \"## 제목\" 같은 칸 제목으로 쓰라고 적어 두세요."
                    : "📋 복사와 ⬇️ 파일로 저장만 있어요."}
              </span>
            </label>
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
            <StepList
              draft={draft}
              employees={employees}
              kinds={kinds}
              kindsError={kindsError}
              readiness={readiness}
              cleared={cleared}
              problems={issues.nodes}
              marks={marks}
              onChange={(next, step) => change(next, step ? { step } : undefined)}
            />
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

            <div className={`grid min-h-0 flex-1 gap-3 ${node || edge ? "lg:grid-cols-[1fr_320px]" : ""}`}>
              <div className={`min-h-[420px] min-w-0 ${talk.busy ? "pointer-events-none" : ""}`}>
                <WorkflowCanvas
                  nodes={draft.nodes}
                  edges={shown}
                  employees={employees}
                  selected={selected}
                  onSelect={select}
                  editable
                  onMove={(id, x, y) => change(moveNode(draft, id, x, y))}
                  onConnect={link}
                  onDisconnect={(s, t) =>
                    pendingEdge && sameEdge(pendingEdge, s, t) ? setPending(null) : change(disconnect(draft, s, t), { step: s })
                  }
                  onRemove={(id) => {
                    change(removeNode(draft, id));
                    select(null);
                  }}
                  onDropEmployee={place}
                  problems={issues.nodes}
                  edgeProblems={arrowProblems}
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
                    kinds={kinds}
                    kindsError={kindsError}
                    readiness={readiness}
                    cleared={cleared.includes(node)}
                    onChange={(d) => change(d, { step: node })}
                    onDone={() => select(null)}
                  />
                </aside>
              )}
              {edge && (
                <aside className="card overflow-y-auto p-4">
                  <EdgeInspector
                    key={edgeKey(edge)}
                    draft={draft}
                    edge={edge}
                    pending={edge === pendingEdge}
                    employees={employees}
                    problems={arrowProblems[edgeKey(edge)] ?? []}
                    onChange={(d) => {
                      if (talk.busy) return; // nothing changes while 💬 works: keep the ↩ waiting too
                      change(d, { step: edge.source });
                      if (edge === pendingEdge) setPending(null);
                    }}
                    onDone={() => select(null)}
                  />
                </aside>
              )}
            </div>
          </>
        )}

      </fieldset>

      {scheduling && workflow && (
        <ScheduleDialog
          workflow={workflow}
          schedules={schedules}
          unsaved={edits !== null}
          onSaved={(s) => onScheduleSaved?.(s)}
          onRemoved={(id) => onScheduleRemoved?.(id)}
          onOpenRun={onOpenRun}
          onClose={() => setScheduling(false)}
          onWorkflowSaved={onSaved}
        />
      )}
      {exporting && workflow && <RecipeExportDialog workflow={workflow} employees={employees} onClose={() => setExporting(false)} />}
      {running && workflow && (
        <RunDialog title={workflow.title} blanks={blanks} fields={workflow.fields} auto={auto} onRun={start} onClose={() => setRunning(false)} />
      )}
    </div>
  );
}

/** ✏️ next to a recipe card box the last 💬 change touched. */
function Changed() {
  return (
    <span className="ml-1 text-xs text-[#6b4fd8]" title="💬 말로 고치기에서 바뀌었어요" role="img" aria-label="바뀜">
      ✏️
    </span>
  );
}

/** 🙋 "이렇게 반영했어요": each answer and the step that shows it. */
function Reflected({
  asked,
  drafted,
  draft,
  employees,
}: {
  asked: AskedFirst;
  /** The draft as it came. */
  drafted: WorkflowDraft;
  draft: WorkflowDraft;
  employees: Employee[];
}) {
  const nameOf = (id: number | null) => employees.find((e) => e.id === id)?.name ?? "담당 없음";
  const lines = becauseLines(asked.because, asked.answers, drafted, draft, nameOf);
  const note = longNote(asked.longAsked, drafted, draft);
  if (lines.length === 0 && !note) return null;
  return (
    <div className="mt-2 border-t-2 border-dashed border-[#c9b8ff] pt-2">
      {lines.length > 0 && (
        <>
          <p className="font-display">🙋 답해 주신 걸 이렇게 반영했어요</p>
          <ul className="mt-1 flex flex-col gap-1">
            {lines.map((l) => (
              <li key={l.kind} className="break-words">
                <b>{l.answer}</b> → {l.step}: {l.text}
              </li>
            ))}
          </ul>
        </>
      )}
      {note && <p className="mt-1 text-[#c24a4a]">{note}</p>}
    </div>
  );
}
