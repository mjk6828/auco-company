"use client";

import { useEffect, useRef, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { workflowApi } from "../api";
import { upsertSchedule } from "../model/schedule";
import type { Schedule, WorkflowLiveMessage } from "../types";

/** ⏰ the office's schedules: first load, live updates (made, changed, came round, removed), re-sync on reconnect. */
export function useSchedules(officeId: number) {
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();
  // live changes while a GET is in flight, re-applied on top of its older snapshot
  const during = useRef<{ saved: Schedule[]; removed: number[]; workflows: number[] } | null>(null);
  // removed for good (ids aren't reused): a late live copy of one must not bring it back
  const gone = useRef(new Set<number>());

  useEffect(() => {
    if (!online) return;
    let stale = false;
    during.current = { saved: [], removed: [], workflows: [] };
    workflowApi.schedules(officeId).then(
      (snapshot) => {
        if (stale) return;
        const live = during.current ?? { saved: [], removed: [], workflows: [] };
        during.current = null;
        const merged = live.saved.reduce(upsertSchedule, snapshot);
        setSchedules(
          merged.filter(
            (s) => !live.removed.includes(s.id) && !live.workflows.includes(s.workflow_id) && !gone.current.has(s.id),
          ),
        );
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

  function saved(s: Schedule) {
    if (gone.current.has(s.id)) return;
    during.current?.saved.push(s);
    setSchedules((list) => upsertSchedule(list, s));
  }

  function removed(id: number) {
    gone.current.add(id);
    during.current?.removed.push(id);
    setSchedules((list) => list.filter((s) => s.id !== id));
  }

  useLive<WorkflowLiveMessage>((m) => {
    if (m.type === "schedule" && m.schedule.office_id === officeId) saved(m.schedule);
    else if (m.type === "schedule_removed" && m.office_id === officeId) removed(m.schedule_id);
    else if (m.type === "workflow_removed" && m.office_id === officeId) {
      // its schedules went with it
      during.current?.workflows.push(m.workflow_id);
      setSchedules((list) => {
        for (const s of list) if (s.workflow_id === m.workflow_id) gone.current.add(s.id);
        return list.filter((s) => s.workflow_id !== m.workflow_id);
      });
    }
  });

  return { schedules, error, saved, removed };
}
