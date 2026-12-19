import { json, req } from "@/shared/api";
import type { DivisionIssue, DivisionIssueDetail, PartDraft, TeamInfo } from "./types";

export const divisionsApi = {
  issues: (divisionId: number) => req<DivisionIssue[]>(`/api/divisions/${divisionId}/issues`),
  post: (divisionId: number, body: { title: string; body: string; priority: string; office_ids: number[] }) =>
    req<DivisionIssue>(`/api/divisions/${divisionId}/issues`, { method: "POST", body: json(body) }),
  detail: (id: number) => req<DivisionIssueDetail>(`/api/division-issues/${id}`),
  /** 📋 본부 처리, or 🔁 다시 회의 with a memo. */
  start: (id: number, note = "") =>
    req<DivisionIssue>(`/api/division-issues/${id}/start`, { method: "POST", body: json({ note }) }),
  /** ✏️ 저장: edits on top of the split whose key is `baseKey`. */
  revise: (id: number, summary: string, parts: PartDraft[], baseKey: string) =>
    req<DivisionIssue>(`/api/division-issues/${id}/split`, {
      method: "PUT",
      body: json({ summary, parts, split_key: baseKey }),
    }),
  /** ▶ 나누기 the split the owner saw. */
  approve: (id: number, splitKey: string) =>
    req<DivisionIssue>(`/api/division-issues/${id}/split/approve`, { method: "POST", body: json({ split_key: splitKey }) }),
  /** A blocked part: ▶ 그래도 시작 (true) or 건너뛰기 (false). */
  decide: (id: number, index: number, start: boolean) =>
    req<DivisionIssue>(`/api/division-issues/${id}/parts/${index}`, { method: "POST", body: json({ start }) }),
  recollect: (id: number, note = "") =>
    req<DivisionIssue>(`/api/division-issues/${id}/recollect`, { method: "POST", body: json({ note }) }),
  finish: (id: number) => req<DivisionIssue>(`/api/division-issues/${id}/done`, { method: "POST" }),
  close: (id: number) => req<DivisionIssue>(`/api/division-issues/${id}/close`, { method: "POST" }),
  /** Every office with its staff: the division's teams, their leads, who said what. */
  teams: () => req<TeamInfo[]>("/api/offices"),
};
