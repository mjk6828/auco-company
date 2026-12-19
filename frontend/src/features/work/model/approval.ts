import type { Approval } from "../types";
import { parseServerTime } from "./display";

/** Keep the list of open requests in step with one live update: pending ones in, everything else out. */
export function applyApproval(list: Approval[], a: Approval): Approval[] {
  const rest = list.filter((x) => x.id !== a.id);
  return a.status === "pending" ? [...rest, a].sort((x, y) => x.id - y.id) : rest;
}

/**
 * The list after a fresh GET: the snapshot, with live updates that arrived while it was loading applied on top
 * (a request decided meanwhile must not come back, one asked meanwhile must not be lost).
 */
export function mergeSnapshot(snapshot: Approval[], liveDuringLoad: Approval[]): Approval[] {
  return liveDuringLoad.reduce(applyApproval, [...snapshot].sort((x, y) => x.id - y.id));
}

/** Seconds left before the request expires on its own (never negative), or null if the time can't be read. */
export function secondsLeft(a: Approval, now: number): number | null {
  const at = parseServerTime(a.expires_at);
  return Number.isNaN(at) ? null : Math.max(0, Math.floor((at - now) / 1000));
}

/** Backend clips long tool input to this many characters, ending with "…". */
export const MAX_DETAIL = 4000;

export function isClipped(detail: string): boolean {
  return detail.length >= MAX_DETAIL && detail.endsWith("…");
}

// Characters that render as nothing (or reorder text) yet still run: bidi controls, zero-width, other controls.
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

/** Make invisible characters visible as ⟨U+XXXX⟩, so what the owner reads is what would run. */
export function revealHidden(text: string): { text: string; hidden: boolean } {
  let hidden = false;
  const shown = text.replace(HIDDEN, (ch) => {
    hidden = true;
    return `⟨U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`;
  });
  return { text: shown, hidden };
}

/** "9:05" style countdown. */
export function formatLeft(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

const HINTS: [RegExp, string][] = [
  [/\brm\b|\bshred\b|\btruncate\b|find\b.*-delete/, "🗑️ 파일을 지울 수 있어요"],
  [/\bsudo\b|\bdoas\b|(^|[;&|]\s*)su\b/, "🛡️ 관리자 권한으로 실행해요"],
  [/\bgit\b.*\b(push|reset|clean|rebase|checkout\s+--)\b/, "🌿 git 기록이나 원격 저장소를 바꿀 수 있어요"],
  [/\b(curl|wget)\b/, "🌐 인터넷에서 받아오거나 보내요"],
  [/\|\s*(ba|z)?sh\b|\beval\b|\b(ba|z)?sh\s+-c\b/, "🧨 받은 내용을 그대로 실행할 수 있어요"],
  [/\b(npm|pnpm|yarn|pip|brew)\s+(i|install|add|uninstall|remove)\b/, "📦 패키지를 설치하거나 지워요"],
  [/\bchmod\b|\bchown\b/, "🔐 파일 권한을 바꿔요"],
  [/\b(kill|pkill|killall)\b/, "⛔ 다른 프로그램을 끌 수 있어요"],
];

const OUTSIDE = "📂 작업 폴더 밖의 경로가 보여요";

/** Paths in a command that point outside `workdir` (~, ../, or an absolute path elsewhere). */
function pathsOutside(command: string, workdir?: string): boolean {
  if (/(^|[\s='"])(~|\.\.)(\/|\s|$)/.test(command)) return true;
  const root = workdir?.replace(/\/+$/, "");
  for (const m of command.matchAll(/(?:^|[\s='"])(\/[^\s'"]*)/g)) {
    const path = m[1];
    if (path === "/dev/null") continue;
    if (!root || !(path === root || path.startsWith(root + "/"))) return true;
  }
  return false;
}

/**
 * Plain-language warnings for the owner, from the command text alone (Bash only).
 * Hints help a person decide; they are not a security check (the server decides what can be "always allowed").
 */
export function riskHints(a: Pick<Approval, "tool" | "detail">, workdir?: string): string[] {
  if (a.tool !== "Bash") return [];
  const hints = HINTS.filter(([re]) => re.test(a.detail)).map(([, hint]) => hint);
  return pathsOutside(a.detail, workdir) ? [...hints, OUTSIDE] : hints;
}

/** What the owner is told about the tool, in words. */
export function toolLabel(tool: string): string {
  return (
    {
      Bash: "명령 실행",
      Write: "파일 쓰기",
      Edit: "파일 고치기",
      MultiEdit: "파일 고치기",
      NotebookEdit: "노트북 고치기",
      WebFetch: "웹페이지 읽기",
      WebSearch: "웹 검색",
    }[tool] ?? tool
  );
}

/** The friendly line shown first: the plain words, else (older requests) the technical summary. */
export function plainLine(a: Pick<Approval, "plain" | "summary">): string {
  return a.plain?.trim() || a.summary;
}

/** "이 사이트는 늘 허용" is offered for a WebFetch rule (one site). */
export function isSiteRule(rule: string | null): boolean {
  return rule !== null && rule.startsWith("WebFetch(domain:");
}
