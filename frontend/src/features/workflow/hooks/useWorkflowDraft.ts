"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/shared/api";
import { workflowApi } from "../api";
import type { AiWorkflowDraft } from "../types";

// When a draft was stopped last: the server needs a moment to end that claude run.
let lastStop = 0;
const STOP_GRACE_MS = 3000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** ✨ AI로 그리기: one request at a time. Stopping (or closing the window) aborts it: the server then stops claude. */
export function useWorkflowDraft(officeId: number) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      if (running.current) lastStop = Date.now();
      running.current?.abort();
    },
    [],
  );

  async function draw(goal: string): Promise<AiWorkflowDraft | null> {
    running.current?.abort();
    const ctrl = new AbortController();
    running.current = ctrl;
    setBusy(true);
    setError(null);
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          return await workflowApi.draft(officeId, goal.trim(), ctrl.signal);
        } catch (err) {
          // "이미 그리고 있어요" right after a stop is the stopped run still ending: wait and try again
          const justStopped = Date.now() - lastStop < STOP_GRACE_MS;
          if (!(err instanceof ApiError && err.status === 409 && justStopped && attempt < 10) || ctrl.signal.aborted) throw err;
          await sleep(300);
          if (ctrl.signal.aborted) return null;
        }
      }
    } catch (err) {
      if (!ctrl.signal.aborted) setError((err as Error).message);
      return null;
    } finally {
      if (running.current === ctrl) {
        running.current = null;
        setBusy(false);
      }
    }
  }

  function stop() {
    if (running.current) lastStop = Date.now();
    running.current?.abort();
    running.current = null;
    setBusy(false);
  }

  return { busy, error, draw, stop };
}
