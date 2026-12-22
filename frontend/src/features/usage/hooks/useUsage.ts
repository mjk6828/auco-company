"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkLiveMessage } from "@/features/work";
import { useLive, useLiveStatus } from "@/shared/live";
import { usageApi } from "../api";
import type { RecipeUsage, RunUsage, UsageSummary } from "../types";

const SETTLE_MS = 1500; // a burst of finishing tasks (a meeting, a recipe step and its path pick) is one refetch
const DONE = new Set(["done", "failed", "cancelled"]);

/**
 * Loads `fetch` for `key` (null: nothing), again when a task ends (once per burst) and by `reload`. An answer
 * for an older key or an older request is dropped. While a new key loads, the last value of the same `group`
 * stays shown (`loading` says so): a run's next step or another period does not blank the screen.
 */
function useRefreshing<T>(key: string | null, fetch: () => Promise<T>, group: string | null = key) {
  const [got, setGot] = useState<{ of: string; group: string | null; value: T } | null>(null);
  const [error, setError] = useState<{ of: string; message: string } | null>(null);
  const online = useLiveStatus();
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(() => {
    if (key === null) return;
    const mine = ++seq.current;
    fetch().then(
      (value) => {
        if (mine !== seq.current) return;
        setGot({ of: key, group, value });
        setError(null);
      },
      (err: Error) => {
        if (mine === seq.current) setError({ of: key, message: err.message });
      },
    );
    // fetch is rebuilt each render; the key says what it fetches
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, group]);

  useEffect(() => {
    if (online) load();
  }, [online, load]);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      seq.current++;
    },
    [key],
  );

  useLive<WorkLiveMessage>((m) => {
    if (key === null || m.type !== "task" || !DONE.has(m.task.status)) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(load, SETTLE_MS);
  });

  const shown = got && key !== null && (got.of === key || got.group === group) ? got : null;
  return {
    value: shown ? shown.value : null,
    loading: key !== null && shown?.of !== key,
    error: error && error.of === key ? error.message : null,
    reload: load,
  };
}

/** 💰 what was used over the last `days` local days: one office, or every office (null). */
export function useUsageSummary(officeId: number | null, days: number, enabled = true) {
  const key = enabled ? `${officeId ?? "all"}:${days}` : null;
  const { value, loading, error, reload } = useRefreshing<UsageSummary>(
    key,
    () => usageApi.summary(officeId, days),
    enabled ? String(officeId ?? "all") : null,
  );
  return { summary: value, loading, error, reload };
}

/** 📋 what one recipe run used. `status` changes (a step ended) fetch it again. */
export function useRunUsage(runId: number, status: string) {
  const { value } = useRefreshing<RunUsage>(`${runId}:${status}`, () => usageApi.ofRun(runId), String(runId));
  return value;
}

/** 📋 each recipe's mean over its last finished runs (workflow id → numbers). */
export function useRecipeUsage(officeId: number) {
  const { value } = useRefreshing<RecipeUsage[]>(String(officeId), () => usageApi.ofRecipes(officeId));
  return new Map((value ?? []).map((r) => [r.workflow_id, r]));
}
