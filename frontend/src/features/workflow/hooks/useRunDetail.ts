"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkLiveMessage } from "@/features/work";
import { useLive, useLiveStatus } from "@/shared/live";
import { workflowApi } from "../api";
import type { EditedResult, RunDetail, WorkflowLiveMessage } from "../types";

/**
 * One run with its node tasks. Keyed by run id (the caller re-mounts for another run).
 * Fetched again (once per burst) when the run or one of its tasks changes.
 */
export function useRunDetail(runId: number) {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();
  const seq = useRef(0); // only the latest fetch may set the state

  const load = useCallback(() => {
    const mine = ++seq.current;
    workflowApi.run(runId).then(
      (d) => {
        if (mine !== seq.current) return;
        setDetail(d);
        setError(null);
      },
      (err: Error) => {
        if (mine === seq.current) setError(err.message);
      },
    );
  }, [runId]);

  useEffect(() => {
    if (online) load();
  }, [online, load]);

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const soon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 150);
  }, [load]);
  useEffect(() => () => clearTimeout(timer.current), []);

  useLive<WorkflowLiveMessage | WorkLiveMessage>((m) => {
    if ((m.type === "run" && m.run.id === runId) || (m.type === "task" && m.task.run_id === runId)) soon();
  });

  /** ✏️ what was just saved, shown right away (another fetch then brings the rest). */
  const setEdited = useCallback(
    (edited: EditedResult | null) => {
      setDetail((d) => d && { ...d, edited });
      load(); // also drops an older fetch still under way
    },
    [load],
  );

  return { detail, error, setEdited };
}
