"use client";

import { useRef, useState } from "react";
import { Modal } from "@/shared/ui";
import { workflowApi } from "../api";
import { usePublications } from "../hooks/usePublications";
import { usePublishPreview } from "../hooks/usePublishPreview";
import {
  BRANCH_PREFIX,
  MAX_PR_BODY,
  MAX_PR_TITLE,
  PUBLISH_STAGES,
  SHOWN_PUBLICATIONS,
  autoSuggestion,
  canOfferPublish,
  publishStatusOf,
  runPublication,
  safePrUrl,
  stageLabel,
  targetLost,
} from "../model/publish";
import type { Publication, PublishPreview, PublishStage, Workflow, WorkflowDraft, WorkflowRun } from "../types";
import { ReadinessBox } from "./ReadinessBox";

/** A PR address as a link only when it is a github.com pull request (new tab, no opener). */
function PrLink({ url, children = "PR 보기" }: { url: string | null; children?: React.ReactNode }) {
  const href = safePrUrl(url);
  if (!href) return null;
  return (
    <a className="underline" href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

/** One try: ✅/⚠️/❌, 🤖 if the app did it, the PR link or the reason. */
function PublicationLine({ p, showTitle = false }: { p: Publication; showTitle?: boolean }) {
  const look = publishStatusOf(p.status);
  return (
    <li className="flex flex-wrap items-center gap-1.5 text-[11px]">
      <span className={`rounded-full px-2 py-0.5 ${look.cls}`}>
        {look.emoji} {look.label}
      </span>
      {p.auto && (
        <span className="rounded-full bg-[#f0ecff] px-1.5 py-0.5" title="앱이 자동으로 올렸어요">
          🤖
        </span>
      )}
      <span className="text-ink-soft">#{p.run_id}</span>
      {showTitle && <span className="min-w-0 truncate">{p.title}</span>}
      <PrLink url={p.url} />
      {p.status === "unsure" && <span className="text-ink-soft">다시 올리기 전에 GitHub에서 PR이 생겼는지 확인해 주세요.</span>}
      {p.reason && <span className="w-full text-ink-soft">{p.reason}</span>}
    </li>
  );
}

/**
 * 📤 on a recipe card: the stage, "자동 올리기를 껐어요: …" when the app turned 🤖 off, the 🤖 suggestion with 켜기,
 * and the last few tries. Nothing at 발행 직전까지.
 */
export function RecipePublishing({ workflow: w, onSaved }: { workflow: Workflow; onSaved?: (w: Workflow) => void }) {
  const shown = w.publish_to !== null && w.publish_stage !== "ready";
  const { record, error, reload } = usePublications(shown ? w.id : null, w.version);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!shown || !w.publish_to) return null;
  const items = record?.items.slice(0, SHOWN_PUBLICATIONS) ?? [];

  async function turnOn() {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      onSaved?.(await workflowApi.autoPublish(w.id, true)); // the recipe's live message says the same
    } catch (err) {
      setNote((err as Error).message);
      reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-xl bg-[#f7f9ff] px-2.5 py-2 text-xs">
      <p className="flex flex-wrap items-center gap-1.5">
        <span className="font-display">📤 {stageLabel(w.publish_stage)}</span>
        <span className="text-ink-soft">· GitHub PR ({BRANCH_PREFIX}{`{${w.publish_to.branch_blank}}`})</span>
      </p>
      {w.auto_off_reason && (
        <p className="rounded-lg bg-[#fff3d6] px-2 py-1" role="status">
          자동 올리기를 껐어요: {w.auto_off_reason}
        </p>
      )}
      {record?.auto_ready && w.publish_stage === "confirm" && <ReadinessBox workflow={w} onSaved={onSaved} />}
      {record?.auto_ready && w.publish_stage === "confirm" && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border-2 border-dashed border-[#c9b8ff] bg-[#f6f2ff] px-2 py-1.5">
          <span className="flex-1">{autoSuggestion(record.auto_after)}</span>
          <button type="button" className="btn btn-primary !px-3 !py-0.5 text-xs" disabled={busy} onClick={turnOn}>
            켜기
          </button>
        </div>
      )}
      {items.length > 0 && (
        <ul className="flex flex-col gap-1" aria-label="최근 발행">
          {items.map((p) => (
            <PublicationLine key={p.id} p={p} />
          ))}
        </ul>
      )}
      {(note || error) && <p className="text-[#d14b4b]">{note ?? error}</p>}
    </div>
  );
}

/** 📤 on a finished run's 결과물 card: this run's last try, and 📤 올리기 (a preview to check and edit first). */
export function RunPublishing({ run, workflow }: { run: WorkflowRun; workflow: Workflow | null }) {
  const offer = canOfferPublish(run, workflow);
  const { record, reload } = usePublications(run.status === "done" && workflow ? workflow.id : null, workflow?.version);
  const [open, setOpen] = useState(false);
  const last = record ? runPublication(record.items, run.id) : undefined;
  const done = last?.status === "published";
  // the run's last try stays shown, and an open dialog stays open, even if the recipe stopped going anywhere meanwhile
  if (!offer && !last && !open) return null;

  return (
    <div className="mt-3 flex flex-col gap-1.5 rounded-xl bg-[#f7f9ff] px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1 text-ink-soft">
          📤 {offer && workflow ? `${stageLabel(workflow.publish_stage)} · ` : ""}GitHub PR
        </span>
        {offer && !done && (
          <button type="button" className="btn btn-primary !py-1 text-sm" onClick={() => setOpen(true)}>
            📤 올리기
          </button>
        )}
      </div>
      {last && (
        <ul>
          <PublicationLine p={last} showTitle />
        </ul>
      )}
      {open && (
        <PublishDialog
          key={run.id}
          runId={run.id}
          lastUnsure={last?.status === "unsure"}
          onPublished={reload}
          onClose={() => {
            setOpen(false);
            reload();
          }}
        />
      )}
    </div>
  );
}

/** 📤 올리기 preview: where it goes, the title and body to check and change (plain text), then 올리기. Only × or 닫기
 * close it, so a half-edited text isn't lost by a stray click. */
function PublishDialog({
  runId,
  lastUnsure,
  onPublished,
  onClose,
}: {
  runId: number;
  /** This run's latest try may have gone up: sending again asks twice. */
  lastUnsure: boolean;
  onPublished: () => void;
  onClose: () => void;
}) {
  const { preview, error } = usePublishPreview(runId);
  const sending = useRef(false);
  const close = () => {
    if (!sending.current) onClose();
  };
  return (
    <Modal title="📤 GitHub에 PR 올리기" onClose={close} width={640} sticky>
      {preview ? (
        <PublishForm
          preview={preview}
          runId={runId}
          lastUnsure={lastUnsure}
          onBusy={(b) => {
            sending.current = b;
          }}
          onPublished={onPublished}
          onClose={close}
        />
      ) : (
        <p className={`text-sm ${error ? "text-[#d14b4b]" : "text-ink-soft"}`} role={error ? "alert" : "status"}>
          {error ?? "어디에 올릴지 확인하는 중…"}
        </p>
      )}
    </Modal>
  );
}

function PublishForm({
  preview,
  runId,
  lastUnsure,
  onBusy,
  onPublished,
  onClose,
}: {
  preview: PublishPreview;
  runId: number;
  lastUnsure: boolean;
  /** While it is sending, the dialog doesn't close. */
  onBusy: (busy: boolean) => void;
  onPublished: () => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(preview.title);
  const [body, setBody] = useState(preview.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<Publication | null>(null);
  // after a failed or unsure try it may already be up: the first press only arms "그래도 다시 올리기"
  const [failed, setFailed] = useState(false);
  const [armed, setArmed] = useState(false);
  const careful = lastUnsure || failed;
  const sending = useRef(false);
  const already = preview.published;
  const blocked = preview.problem ?? (already ? "이 실행은 이미 올렸어요." : null);

  async function send() {
    if (sending.current || blocked) return;
    if (careful && !armed) return setArmed(true);
    sending.current = true;
    onBusy(true);
    setBusy(true);
    setError(null);
    try {
      setMade(await workflowApi.publish(runId, title, body));
    } catch (err) {
      setError((err as Error).message);
      setFailed(true);
      setArmed(false);
    } finally {
      sending.current = false;
      onBusy(false);
      setBusy(false);
      onPublished(); // a failed try is recorded too
    }
  }

  if (made)
    return (
      <div className="flex flex-col items-center gap-3 py-4 text-center">
        <p className="text-4xl" aria-hidden>
          🎉
        </p>
        <p className="font-display text-lg">PR을 올렸어요!</p>
        <p className="text-sm text-ink-soft">
          {made.repo} · {made.branch}
        </p>
        <PrLink url={made.url}>GitHub에서 PR 보기 ↗</PrLink>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          닫기
        </button>
      </div>
    );

  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="rounded-2xl bg-[#eef6ff] px-3 py-2">
        <p className="label">어디에</p>
        {preview.repo && preview.branch ? (
          <p className="font-display">
            🐙 {preview.repo} · <code className="rounded bg-white px-1">{preview.branch}</code> → PR
          </p>
        ) : (
          <p className="text-ink-soft">아직 정할 수 없어요.</p>
        )}
        <p className="mt-0.5 text-xs text-ink-soft">받는 쪽은 저장소의 기본 브랜치예요. 강제로 덮어쓰지 않아요.</p>
      </div>
      {already && (
        <p className="rounded-2xl bg-[#e6f7ee] px-3 py-2">
          ✅ 이미 올렸어요. <PrLink url={already} />
        </p>
      )}
      {preview.problem && <p className="rounded-2xl bg-[#ffecec] px-3 py-2 text-[#c24a4a]">😵 {preview.problem}</p>}
      <p className="rounded-xl bg-[#fff1e6] p-2 text-xs text-[#a5531c]">
        PR은 저장소를 볼 수 있는 사람 모두에게 보여요. 본문은 직원이 쓴 결과물이에요. 내 컴퓨터 경로나 비밀값이 없는지
        확인하고, 필요하면 고쳐 주세요.
      </p>
      <label className="flex flex-col gap-1">
        <span className="label">PR 제목</span>
        <input className="input" maxLength={MAX_PR_TITLE} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">PR 본문</span>
        <textarea
          className="input min-h-56 font-mono text-xs leading-5"
          maxLength={MAX_PR_BODY}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      {error && (
        <p className="text-[#d14b4b]" role="alert">
          {error}
        </p>
      )}
      {careful && (
        <p className="rounded-2xl bg-[#fff3d6] px-3 py-2" role="alert">
          ⚠️ 앞선 시도가 올라갔을 수 있어요. GitHub에서 확인한 뒤 다시 올려 주세요.
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
          취소
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || blocked !== null || !title.trim()}
          title={blocked ?? undefined}
          onClick={send}
        >
          {busy ? "올리는 중…" : careful && armed ? "그래도 다시 올리기" : careful ? "📤 다시 올리기" : "📤 올리기"}
        </button>
      </div>
    </div>
  );
}

/**
 * 📤 발행 in the editor's 레시피 카드: the stage (발행 직전까지 / 확인 후 올리기; 🤖 shown, not picked, with 자동 끄기)
 * and which blank gives the PR's branch name.
 */
export function PublishSettings({
  draft,
  blanks,
  onChange,
  onAutoOff,
  busy,
  offReason = "",
}: {
  draft: WorkflowDraft;
  blanks: string[];
  onChange: (next: WorkflowDraft) => void;
  /** 🤖 → 확인 후 올리기. */
  onAutoOff: () => void;
  busy: boolean;
  /** Why the app turned 🤖 off ("" when it didn't). */
  offReason?: string;
}) {
  const stage: PublishStage = draft.publish_stage ?? "ready";
  const target = draft.publish_to ?? null;
  const lost = targetLost(draft, blanks);
  const chosen = target && !lost ? target.branch_blank : "";

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-[#f7f9ff] p-2.5 md:col-span-2">
      <span className="label">📤 발행</span>
      <div className="flex flex-wrap gap-2">
        {stage === "auto" ? (
          <span className="flex items-center gap-2 rounded-xl bg-[#f0ecff] px-3 py-1 text-sm">
            🤖 자동으로 올려요
            <button type="button" className="btn btn-ghost !px-2 !py-0.5 text-xs" disabled={busy} onClick={onAutoOff}>
              자동 끄기
            </button>
          </span>
        ) : (
          <select
            className="input !w-auto !py-1 text-sm"
            aria-label="발행 단계"
            value={stage}
            onChange={(e) => onChange({ ...draft, publish_stage: e.target.value as PublishStage })}
          >
            <option value="ready">{PUBLISH_STAGES.ready.label}</option>
            <option value="confirm">{PUBLISH_STAGES.confirm.label}</option>
          </select>
        )}
        <select
          className="input !w-auto min-w-0 flex-1 !py-1 text-sm"
          aria-label="브랜치 이름을 받을 칸"
          value={chosen}
          disabled={blanks.length === 0}
          onChange={(e) =>
            onChange({
              ...draft,
              publish_to: e.target.value ? { kind: "github_pr", branch_blank: e.target.value } : null,
              // no target: it can only stay 발행 직전까지
              ...(e.target.value ? {} : { publish_stage: "ready" as const }),
            })
          }
        >
          <option value="">GitHub PR로 올리지 않음</option>
          {blanks.map((b) => (
            <option key={b} value={b}>
              GitHub PR · 브랜치 이름은 {`{${b}}`} 칸
            </option>
          ))}
        </select>
      </div>
      <p className="text-xs text-ink-soft">
        {PUBLISH_STAGES[stage].hint}.{" "}
        {blanks.length === 0
          ? "GitHub PR로 올리려면 지시에 브랜치 이름을 받을 칸(예: {이름})을 넣어 주세요."
          : `브랜치는 ${BRANCH_PREFIX}<그 칸에 적은 값>, 영문 소문자·숫자·-로 적어요. 저장소는 사무실 폴더의 GitHub origin이에요.`}
      </p>
      {stage === "auto" && <p className="text-xs text-[#b58300]">순서·지시·올릴 곳을 고치면 확인 후 올리기로 돌아가요.</p>}
      {offReason && <p className="rounded-lg bg-[#fff3d6] px-2 py-1 text-xs">자동 올리기를 껐어요: {offReason}</p>}
      {lost && target && (
        <p className="text-xs text-[#c24a4a]">
          지시에 {`{${target.branch_blank}}`} 칸이 없어요. 이대로 저장하면 올릴 곳이 지워지고 발행 직전까지로 바뀌어요.
        </p>
      )}
    </div>
  );
}
