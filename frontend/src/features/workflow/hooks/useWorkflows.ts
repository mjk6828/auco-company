"use client";

import { useEffect, useRef, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { workflowApi } from "../api";
import { mergeSnapshot, upsertById } from "../model/graph";
import type { Workflow, WorkflowLiveMessage } from "../types";

/** The office's saved workflows: first load, live updates, and a re-sync after reconnecting. */
export function useWorkflows(officeId: number) {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();
  // live updates (and removals) that arrive while a GET is in flight, re-applied on top of its older snapshot
  const during = useRef<{ saved: Workflow[]; removed: number[] } | null>(null);

  useEffect(() => {
    if (!online) return;
    let stale = false;
    during.current = { saved: [], removed: [] };
    workflowApi.list(officeId).then(
      (snapshot) => {
        if (stale) return;
        const live = during.current ?? { saved: [], removed: [] };
        during.current = null;
        setWorkflows(mergeSnapshot(snapshot, live.saved).filter((w) => !live.removed.includes(w.id)));
        setLoaded(true);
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

  function saved(w: Workflow) {
    during.current?.saved.push(w);
    setWorkflows((list) => {
      const had = list.find((x) => x.id === w.id);
      return had && had.version > w.version ? list : upsertById(list, w);
    });
  }

  function removed(id: number) {
    during.current?.removed.push(id);
    setWorkflows((list) => list.filter((w) => w.id !== id));
  }

  useLive<WorkflowLiveMessage>((m) => {
    if (m.type === "workflow" && m.workflow.office_id === officeId) saved(m.workflow);
    else if (m.type === "workflow_removed" && m.office_id === officeId) removed(m.workflow_id);
  });

  return { workflows, loaded, error, saved, removed };
}
