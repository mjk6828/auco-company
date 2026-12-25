import { isJoinedShell } from "@/shared/text";
import type { Approval } from "../types";

/**
 * 🔑 "허용하고, 이 단계에서는 늘 …" on a recipe step's approval card: what it would remember there. The backend says
 * it (`approval.step`); this only turns it into the card's words.
 */
export type StepRemember =
  | { kind: "bundle"; grant: string; label: string; step: string; all: boolean }
  | { kind: "rule"; grant: string; step: string }
  /** A command nothing can remember (joined with &&, a pipe…): the card says to run them one at a time. */
  | { kind: "joined" };

/** The step's name for the button: "'3. 토리' 단계" or "이 단계". */
function stepWords(name: string): string {
  return name.trim() ? `이 레시피의 '${name.trim()}' 단계` : "이 단계";
}

/** A shell command joined with others (&&, ;, a pipe, a redirect…): it can't be remembered as it is, but could be
 * if the step ran its commands one at a time. */
export function isJoinedCommand(tool: string, command: string): boolean {
  return tool === "Bash" && isJoinedShell(command);
}

/** null: not a recipe step's request, or nothing to say about it (a tool the step can't remember, like 파일 쓰기, or a
 * risky command that is only ever allowed once). */
export function stepRemember(a: Pick<Approval, "tool" | "detail" | "step">): StepRemember | null {
  if (!a.step) return null;
  const offer = a.step.offer;
  if (!offer) return isJoinedCommand(a.tool, a.detail) ? { kind: "joined" } : null;
  const step = stepWords(a.step.name);
  if (offer.grant.startsWith("@")) return { kind: "bundle", grant: offer.grant, label: offer.label || offer.grant, step, all: offer.all === true };
  return { kind: "rule", grant: offer.grant, step };
}

/** The button's words. */
export function stepButtonText(r: Exclude<StepRemember, { kind: "joined" }>): string {
  if (r.kind === "bundle") return `✅ 허용하고, ${r.step}에서는 늘 ${r.label}`;
  return `✅ 허용하고, ${r.step}에서는 ${r.grant.startsWith("WebFetch(") ? "이 사이트" : "이 명령"} 늘 허용`;
}

/** The second button, for what may be given to every step at once. */
export function allStepsButtonText(r: StepRemember): string | null {
  return r.kind === "bundle" && r.all ? `✅ 허용하고, 이 레시피의 모든 단계에서 늘 ${r.label}` : null;
}

export const UNSEEN_NOTE =
  "🔎 이번 실행의 검색 결과에 없던 주소예요. 다른 페이지의 링크이거나 직원이 직접 지은 주소일 수 있으니, 자세히에서 주소를 보고 정해 주세요.";

export const JOINED_NOTE = "명령을 이어 붙여서 기억할 수 없어요. 하나씩 실행하게 지시를 고치면 기억할 수 있어요.";
