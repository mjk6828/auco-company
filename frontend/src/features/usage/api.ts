import { json, req } from "@/shared/api";
import type { RecipeUsage, RunUsage, UsageAlert, UsageSummary } from "./types";
import { tzOffset } from "./model/format";

export const usageApi = {
  /** null office: every office (with the per-office rows, for the lobby) */
  summary: (officeId: number | null, days: number) => {
    const q = new URLSearchParams({ days: String(days), tz: String(tzOffset()) });
    if (officeId !== null) q.set("office_id", String(officeId));
    return req<UsageSummary>(`/api/usage?${q}`);
  },
  setAlert: (dailyUsd: number | null) =>
    req<UsageAlert>(`/api/usage/alert?tz=${tzOffset()}`, { method: "PUT", body: json({ daily_usd: dailyUsd }) }),
  ofRun: (runId: number) => req<RunUsage>(`/api/runs/${runId}/usage`),
  ofRecipes: (officeId: number) => req<RecipeUsage[]>(`/api/offices/${officeId}/recipe-usage`),
};
