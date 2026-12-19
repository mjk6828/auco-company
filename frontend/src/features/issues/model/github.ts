import type { Issue } from "../types";

/** 🐙 at most this many issues per import (the server says the same). */
export const MAX_IMPORT = 10;

const GITHUB_ISSUE = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/\d+$/;

const GITHUB_COMMENT = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/\d+(#issuecomment-\d+)?$/;

/** A link we open only if it is a github.com issue page (the server makes it; this keeps any other href out). */
export function githubHref(url: string | null | undefined): string | null {
  return url && GITHUB_ISSUE.test(url) ? url : null;
}

/** The posted report's link: a github.com issue page, or a comment on one. */
export function commentHref(url: string | null | undefined): string | null {
  return url && GITHUB_COMMENT.test(url) ? url : null;
}

/** GitHub allows 65,536 characters in a comment (the server takes 65,000). */
export const MAX_COMMENT = 65_000;

/** What the preview starts with: the lead's report as it is, signed. The owner edits it before posting. */
export function reportDraft(report: string, leadName?: string): string {
  const who = leadName ? `👑 팀장 ${leadName}의 최종 보고` : "👑 팀장의 최종 보고";
  return `${report.trim()}\n\n— auco-company ${who}`;
}

/** 🐙 GitHub에 보고 올리기: an imported issue whose lead has reported. */
export function canPostReport(issue: Pick<Issue, "github" | "status" | "report">): boolean {
  return !!issue.github && !!issue.report && (issue.status === "review" || issue.status === "done");
}

/** 🐙 GitHub에서 닫기 (or 다시 닫기): finished here, still open there as far as we know. */
export function canCloseOnGitHub(issue: Pick<Issue, "github" | "status">): boolean {
  return !!issue.github && (issue.status === "done" || issue.status === "closed") && issue.github.state !== "closed";
}

/** "🐙 #12" on the board, or null for the owner's own issues. */
export function githubBadge(issue: Pick<Issue, "github">): string | null {
  return issue.github ? `🐙 #${issue.github.number}` : null;
}

/** Imported, and GitHub has closed it since: worth telling the owner. */
export function closedOnGitHub(issue: Pick<Issue, "github">): boolean {
  return issue.github?.state === "closed";
}

/** 🔄 다시 가져오기 changes the words only before work starts (the server says the same). */
export function canRefresh(issue: Pick<Issue, "github" | "status">): boolean {
  return !!issue.github && !["done", "closed"].includes(issue.status);
}

/** Toggle one number in the pick, never more than MAX_IMPORT. */
export function togglePick(picked: number[], n: number): number[] {
  if (picked.includes(n)) return picked.filter((x) => x !== n);
  return picked.length >= MAX_IMPORT ? picked : [...picked, n];
}
