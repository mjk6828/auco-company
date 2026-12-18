"use client";

import { useEffect, useState } from "react";
import { workApi } from "../api";
import type { Task, TaskEvent } from "../types";

/** Stored events of a task while it is open, merged with events that arrived live. */
export function useTaskEvents(task: Task, open: boolean, liveEvents: TaskEvent[]) {
  const [events, setEvents] = useState<TaskEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    workApi.events(task.id).then(setEvents, (e) => setError(e.message));
  }, [open, task.id, task.status]);

  const all = [...(events ?? [])];
  for (const ev of liveEvents) if (!all.some((x) => x.id === ev.id)) all.push(ev);

  return { events: all, loading: !events && !error, error };
}
