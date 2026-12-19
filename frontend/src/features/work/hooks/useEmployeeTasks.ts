"use client";

import { useEffect, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { workApi } from "../api";
import type { Task, TaskEvent, WorkLiveMessage } from "../types";

/**
 * An employee's task history, kept live. Mount it keyed by employee id (and the task to open):
 * state starts fresh per employee instead of being reset in an effect.
 */
export function useEmployeeTasks(employeeId: number, focusTaskId: number | null = null) {
  const [tasks, setTasks] = useState<Task[]>([]);
  // opened from the 📥 보고함: that task, otherwise the newest once loaded
  const [openId, setOpenId] = useState<number | null>(focusTaskId);
  const [live, setLive] = useState<Record<number, TaskEvent[]>>({});
  const online = useLiveStatus();

  // Load on mount and again after the live connection comes back: task changes sent while it was down are lost.
  useEffect(() => {
    if (!online) return;
    let alive = true;
    workApi.tasks(employeeId).then(
      (t) => {
        if (!alive) return;
        setTasks(t);
        setOpenId((o) => o ?? t[0]?.id ?? null);
      },
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [employeeId, online]);

  useLive<WorkLiveMessage>((m) => {
    if (m.type === "task" && m.task.employee_id === employeeId) {
      setTasks((ts) => {
        const i = ts.findIndex((t) => t.id === m.task.id);
        if (i === -1) return [m.task, ...ts];
        const next = [...ts];
        next[i] = m.task;
        return next;
      });
    } else if (m.type === "task_event" && m.employee_id === employeeId) {
      setLive((l) => ({ ...l, [m.event.task_id]: [...(l[m.event.task_id] ?? []), m.event] }));
    }
  });

  return { tasks, openId, setOpenId, liveEvents: live };
}
