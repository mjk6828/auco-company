import type { Approval } from "../types";
import { parseServerTime } from "./display";

/** Keep the list of open requests in step with one live update: pending ones in, everything else out. */
export function applyApproval(list: Approval[], a: Approval): Approval[] {
  const rest = list.filter((x) => x.id !== a.id);
  return a.status === "pending" ? [...rest, a].sort((x, y) => x.id - y.id) : rest;
}

/** Seconds left before the request expires on its own (never negative). */
export function secondsLeft(a: Approval, now: number): number {
  return Math.max(0, Math.floor((parseServerTime(a.expires_at) - now) / 1000));
}

/** "9:05" style countdown. */
export function formatLeft(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

const HINTS: [RegExp, string][] = [
  [/\brm\b|\bshred\b|\btruncate\b|find\b.*-delete/, "🗑️ 파일을 지울 수 있어요"],
  [/\bsudo\b|\bsu\b|\bdoas\b/, "🛡️ 관리자 권한으로 실행해요"],
  [/\bgit\b.*\b(push|reset|clean|rebase|checkout\s+--)\b/, "🌿 git 기록이나 원격 저장소를 바꿀 수 있어요"],
  [/\b(curl|wget)\b/, "🌐 인터넷에서 받아오거나 보내요"],
  [/\|\s*(ba|z)?sh\b|\beval\b|\b(ba|z)?sh\s+-c\b/, "🧨 받은 내용을 그대로 실행할 수 있어요"],
  [/\b(npm|pnpm|yarn|pip|brew)\s+(i|install|add|uninstall|remove)\b/, "📦 패키지를 설치하거나 지워요"],
  [/\bchmod\b|\bchown\b/, "🔐 파일 권한을 바꿔요"],
  [/\b(kill|pkill|killall)\b/, "⛔ 다른 프로그램을 끌 수 있어요"],
  [/(^|\s)(~\/|\/(?!dev\/null)|\.\.\/)/, "📂 작업 폴더 밖의 경로가 보여요"],
];

/**
 * Plain-language warnings for the owner, from the command text alone (Bash only).
 * Hints help a person decide; they are not a security check (the server decides what can be "always allowed").
 */
export function riskHints(a: Pick<Approval, "tool" | "detail">): string[] {
  if (a.tool !== "Bash") return [];
  return HINTS.filter(([re]) => re.test(a.detail)).map(([, hint]) => hint);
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
