import type { Publication, PublishStage, PublishStatus, Workflow, WorkflowDraft, WorkflowRun } from "../types";

/** Same as the backend (work/domain/publication.py). */
export const BRANCH_PREFIX = "auco/";
const BRANCH_NAME = /^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$/;
export const MAX_PR_TITLE = 200;
export const MAX_PR_BODY = 65_000;
/** A PR address as the backend stores it; anything else is not made a link. */
const PR_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+$/;
/** How many records a recipe card shows. */
export const SHOWN_PUBLICATIONS = 3;

/** 📤 발행 단계 in the owner's words. "auto" is only shown, never picked in the editor. */
export const PUBLISH_STAGES: Record<PublishStage, { label: string; hint: string }> = {
  ready: { label: "발행 직전까지", hint: "결과물을 복사해서 직접 올려요" },
  confirm: { label: "확인 후 올리기", hint: "끝나면 📤 올리기에서 미리 보고 눌러야 올라가요" },
  auto: { label: "🤖 자동으로 올리기", hint: "끝나면 앱이 미리 보기 그대로 올려요" },
};

export function stageLabel(stage: string): string {
  return stage in PUBLISH_STAGES ? PUBLISH_STAGES[stage as PublishStage].label : PUBLISH_STAGES.ready.label;
}

/** The branch a blank's value gives: `auco/<value>` (lowercase letters, digits, single "-", 1–30), or why not. */
export function branchFor(value: string): { branch: string | null; problem: string | null } {
  const name = value.trim();
  if (!name) return { branch: null, problem: "브랜치 이름 칸이 비어 있어요." };
  if (!BRANCH_NAME.test(name) || name.includes("--"))
    return { branch: null, problem: "브랜치 이름 칸은 영문 소문자·숫자·-로 된 1~30자여야 올릴 수 있어요." };
  return { branch: BRANCH_PREFIX + name, problem: null };
}

/** The PR address to link to, only a github.com pull request (else null: shown as text or not at all). */
export function safePrUrl(url: unknown): string | null {
  return typeof url === "string" && PR_URL.test(url) ? url : null;
}

/** Show 📤 올리기 on a run's 결과물 card: it finished and its recipe goes somewhere (확인 후 or 🤖). */
export function canOfferPublish(
  run: Pick<WorkflowRun, "status" | "workflow_id">,
  workflow: Pick<Workflow, "id" | "publish_stage" | "publish_to"> | null | undefined,
): boolean {
  return (
    run.status === "done" &&
    !!workflow &&
    run.workflow_id === workflow.id &&
    workflow.publish_to !== null &&
    workflow.publish_stage !== "ready"
  );
}

/** Why the editor's 발행 settings can't be saved (null: fine). */
export function publishProblem(d: Pick<WorkflowDraft, "publish_stage" | "publish_to">): string | null {
  if ((d.publish_stage ?? "ready") !== "ready" && !d.publish_to)
    return "확인 후 올리기는 브랜치 이름을 받을 칸을 먼저 골라 주세요.";
  return null;
}

/** The target's blank is gone from the orders: saving drops the target and goes back to 발행 직전까지. */
export function targetLost(d: Pick<WorkflowDraft, "publish_to">, blanks: string[]): boolean {
  return !!d.publish_to && !blanks.includes(d.publish_to.branch_blank);
}

/**
 * The 발행 part of the save body: a target whose blank is gone is dropped (with the stage back to "ready", like the
 * backend does when a blank disappears), so saving isn't refused for it. Left out stays left out, and "auto" is never
 * sent (only `auto-publish` turns it on; left out keeps it, or the backend's own turning off when the steps changed).
 */
export function publishBody(
  d: Pick<WorkflowDraft, "publish_stage" | "publish_to">,
  blanks: string[],
): Pick<WorkflowDraft, "publish_stage" | "publish_to"> {
  const out: Pick<WorkflowDraft, "publish_stage" | "publish_to"> = {};
  if (d.publish_to !== undefined) out.publish_to = d.publish_to;
  if (d.publish_stage !== undefined && d.publish_stage !== "auto") out.publish_stage = d.publish_stage;
  if (targetLost(d, blanks)) {
    out.publish_to = null;
    out.publish_stage = "ready";
  }
  return out;
}

/** 📤 how a try went. */
export const PUBLISH_STATUS: Record<PublishStatus, { emoji: string; label: string; cls: string }> = {
  published: { emoji: "✅", label: "올렸어요", cls: "bg-[#e6f7ee] text-[#2f9461]" },
  unsure: { emoji: "⚠️", label: "확인 필요", cls: "bg-[#fff3d6] text-[#b58300]" },
  failed: { emoji: "❌", label: "못 올렸어요", cls: "bg-[#ffecec] text-[#c24a4a]" },
};

export function publishStatusOf(status: string): { emoji: string; label: string; cls: string } {
  return PUBLISH_STATUS[status as PublishStatus] ?? PUBLISH_STATUS.failed;
}

/** The run's latest try (records come newest first). */
export function runPublication(items: Publication[], runId: number): Publication | undefined {
  return items.find((p) => p.run_id === runId);
}

/** 🤖 the suggestion line on a recipe card. */
export function autoSuggestion(after: number): string {
  return `🤖 최근 ${after}번 모두 👍이고 올렸어요. 다음부터 자동으로 올릴까요?`;
}
