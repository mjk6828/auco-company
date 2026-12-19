"use client";

import { useEffect, useRef, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { workflowApi } from "../api";
import { mergeSnapshot, upsertById } from "../model/graph";
import type { WorkflowLiveMessage, WorkflowRun } from "../types";

const SHOWN = 20;

/** The office's latest workflow runs (newest first): first load, live updates, re-sync after reconnecting. */
export function useRuns(officeId: number) {
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();
  const during = useRef<WorkflowRun[] | null>(null);

  useEffect(() => {
    if (!online) return;
    let stale = false;
    during.current = [];
    workflowApi.runs(officeId).then(
      (snapshot) => {
        if (stale) return;
        const live = during.current ?? [];
        during.current = null;
        setRuns(mergeSnapshot(snapshot, live, true).slice(0, SHOWN));
        setError(null);
      },
      (err: Error) => {
        if (stale) return;
        during.current = null;
        setError(err.message);
      },
    );
    return () => {
      stale = true;
    };
  }, [online, officeId]);

  /** Show a change right away (the live message confirms it). */
  function changed(run: WorkflowRun) {
    during.current?.push(run);
    setRuns((list) => {
      const had = list.find((x) => x.id === run.id);
      return had && had.version > run.version ? list : upsertById(list, run, true).slice(0, SHOWN);
    });
  }

  useLive<WorkflowLiveMessage>((m) => {
    if (m.type === "run" && m.run.office_id === officeId) changed(m.run);
  });

  return { runs, error, changed };
}
