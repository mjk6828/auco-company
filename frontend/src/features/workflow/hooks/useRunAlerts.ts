"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef } from "react";
import { useNotifySetting } from "@/features/work";
import { workflowApi } from "../api";
import { deliverableText } from "../model/recipe";
import { shownText } from "../model/resultEdit";
import { freshEnds, runNotice } from "../model/runAlerts";
import type { RunStatus, WorkflowRun } from "../types";

/** 🔔 on, and this tab not being looked at: a browser notification when a run is done, stops, or waits for the owner.
 * A click opens it: with `open` while that screen is still the one shown, else on the recipe screen. */
export function useRunAlerts(officeId: number, runs: WorkflowRun[], open?: (runId: number) => void) {
  const router = useRouter();
  const here = useRef(false); // false too while Next keeps this screen hidden
  const [notify] = useNotifySetting();
  const seen = useRef(new Map<number, RunStatus>());
  const onOpen = useEffectEvent((id: number) => {
    if (open && here.current) open(id);
    else router.push(`/office/${officeId}/workflows?run=${id}`);
  });
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const show = useEffectEvent(async (run: WorkflowRun) => {
    let result: string | null = null;
    if (run.status === "done") {
      try {
        const detail = await workflowApi.run(run.id);
        result = shownText(deliverableText(detail.run, detail.tasks), detail.edited ?? null);
      } catch {} // the news matters more than its exact words
    }
    try {
      const n = new Notification(...noticeArgs(run, result));
      n.onclick = () => {
        window.focus();
        n.close();
        onOpen(run.id);
      };
    } catch {} // some browsers only allow notifications from a service worker
  });

  useEffect(() => {
    const fresh = freshEnds(seen.current, runs);
    if (notify !== "on" || !document.hidden) return;
    for (const r of fresh) void show(r);
  }, [runs, notify]);
}

function noticeArgs(run: WorkflowRun, result: string | null): [string, NotificationOptions] {
  const { title, body } = runNotice(run, result);
  return [title, { body, tag: `auco-run-${run.id}-${run.status}` }];
}
