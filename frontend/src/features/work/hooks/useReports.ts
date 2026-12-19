"use client";

import { useEffect, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { workApi } from "../api";
import { REPORT_LIMIT, applyReport, isReport } from "../model/reports";
import type { Task, WorkLiveMessage } from "../types";

/** 📥 보고함: the office's finished work, newest first, kept live while mounted. */
export function useReports(officeId: number) {
  const [reports, setReports] = useState<Task[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();

  // Load on mount and again after the live connection comes back: reports sent while it was down are lost.
  useEffect(() => {
    if (!online) return;
    let alive = true;
    workApi.reports(officeId, REPORT_LIMIT).then(
      (r) => {
        if (!alive) return;
        // a report heard live while this was loading stays in
        setReports((now) => (now ?? []).reduce((list, t) => applyReport(list, t, officeId), r));
        setError(null);
      },
      (err: Error) => alive && setError(err.message),
    );
    return () => {
      alive = false;
    };
  }, [officeId, online]);

  useLive<WorkLiveMessage>((m) => {
    if (m.type === "task" && m.task.office_id === officeId && isReport(m.task))
      setReports((list) => applyReport(list ?? [], m.task, officeId));
  });

  return { reports, error };
}
