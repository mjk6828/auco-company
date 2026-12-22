/** 💰 사용량 (backend `work/application/usage.py`). Numbers only: no agent text in here. */

export type UsageKind = "order" | "routine" | "meeting" | "issue" | "report" | "recipe" | "path" | "draft";

export type Totals = {
  cost_usd: number;
  /** input + output + cache writes: the big number next to the estimate */
  tokens: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  count: number;
  /** stopped processes: what they used so far ("at least") */
  inexact: number;
  no_cost: number;
};

export type UsageRow = { key: string; label: string; totals: Totals };
export type DayRow = { date: string; totals: Totals; by_kind: Partial<Record<string, number>> };

export type TopItem = {
  kind: string;
  label: string;
  detail: string;
  office_id: number | null;
  employee_id: number | null;
  task_id: number | null;
  run_id: number | null;
  workflow_id: number | null;
  at: string;
  totals: Totals;
};

export type LimitWindow = { name: string; used: number; resets_at: string | null };
export type UsageAlert = { daily_usd: number | null; today_cost_usd: number; over: boolean };

export type UsageSummary = {
  since: string;
  days: DayRow[];
  total: Totals;
  employees: UsageRow[];
  kinds: UsageRow[];
  recipes: UsageRow[];
  offices: UsageRow[];
  top: TopItem[];
  limits: LimitWindow[];
  limits_seen_at: string | null;
  alert: UsageAlert;
};

export type RunUsage = { run_id: number; totals: Totals; by_kind: Partial<Record<string, number>> };
export type RecipeUsage = { workflow_id: number; runs: number; avg_cost_usd: number; avg_tokens: number };
