import type { Issue } from "../types";

/** 🐙 at most this many issues per import (the server says the same). */
export const MAX_IMPORT = 10;

const GITHUB_ISSUE = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/\d+$/;

/** A link we open only if it is a github.com issue page (the server makes it; this keeps any other href out). */
export function githubHref(url: string | null | undefined): string | null {
  return url && GITHUB_ISSUE.test(url) ? url : null;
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
