import { json, req } from "@/shared/api";
import type { GitHubImport, GitHubItem, GitHubStatus, Issue, IssueDetail, Plan, Priority } from "./types";

export const issuesApi = {
  list: (officeId: number) => req<Issue[]>(`/api/offices/${officeId}/issues`),
  post: (officeId: number, body: { title: string; body: string; priority: Priority }) =>
    req<Issue>(`/api/offices/${officeId}/issues`, { method: "POST", body: json(body) }),
  edit: (id: number, body: Partial<Pick<Issue, "title" | "body" | "priority">>) =>
    req<Issue>(`/api/issues/${id}`, { method: "PATCH", body: json(body) }),
  detail: (id: number) => req<IssueDetail>(`/api/issues/${id}`),
  /** 📋 이슈 처리: the lead opens a meeting. */
  start: (id: number, rounds: number) => req<Issue>(`/api/issues/${id}/start`, { method: "POST", body: json({ rounds }) }),
  rethink: (id: number, note: string) => req<Issue>(`/api/issues/${id}/rethink`, { method: "POST", body: json({ note }) }),
  /** ✏️ 저장: `plan` is the edited one, `baseKey` the `key` of the plan the edits started from. */
  revisePlan: (id: number, plan: Plan, baseKey: string) =>
    req<Issue>(`/api/issues/${id}/plan`, {
      method: "PUT",
      body: json({ summary: plan.summary, tasks: plan.tasks, plan_key: baseKey }),
    }),
  /** ▶ 진행 the plan the owner saw (`planKey` = that plan's `key`). */
  approve: (id: number, planKey: string) =>
    req<Issue>(`/api/issues/${id}/plan/approve`, { method: "POST", body: json({ plan_key: planKey }) }),
  finish: (id: number) => req<Issue>(`/api/issues/${id}/done`, { method: "POST" }),
  close: (id: number) => req<Issue>(`/api/issues/${id}/close`, { method: "POST" }),
  /** 🐙 the office folder's GitHub repository, and whether `gh` can read it. */
  githubStatus: (officeId: number) => req<GitHubStatus>(`/api/offices/${officeId}/github`),
  githubIssues: (officeId: number, q: string) =>
    req<GitHubItem[]>(`/api/offices/${officeId}/github/issues?${new URLSearchParams({ q })}`),
  githubImport: (officeId: number, numbers: number[]) =>
    req<GitHubImport>(`/api/offices/${officeId}/github/import`, { method: "POST", body: json({ numbers }) }),
  githubRefresh: (id: number) => req<Issue>(`/api/issues/${id}/github/refresh`, { method: "POST" }),
  /** 🐙 writes to GitHub: the text the owner checked in the preview, as a comment on the linked issue. */
  githubComment: (id: number, body: string) =>
    req<Issue>(`/api/issues/${id}/github/comment`, { method: "POST", body: json({ body }) }),
  /** 🐙 writes to GitHub: close the linked issue (after ✅ 완료 here). */
  githubClose: (id: number) => req<Issue>(`/api/issues/${id}/github/close`, { method: "POST" }),
};
