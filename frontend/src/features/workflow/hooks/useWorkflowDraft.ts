"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/shared/api";
import { workflowApi } from "../api";
import type { GivenAnswer, RecipeNow, RunLook } from "../types";

// When a draft was stopped last: the server needs a moment to end that claude run.
let lastStop = 0;
const STOP_GRACE_MS = 3000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** ✨ 말로 짜기 / 💬 말로 고치기: one request at a time. Stopping (or closing the window) aborts it: the server then
 * stops claude. */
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

  /** 🙋 what to ask before drafting this goal. */
  const ask = (goal: string) => send((signal) => workflowApi.questions(officeId, goal.trim(), signal));
  /** ✨ a new recipe from one line (and the owner's answers). */
  const draw = (goal: string, answers: GivenAnswer[] = [], long = false) =>
    send((signal) => workflowApi.draft(officeId, goal.trim(), signal, answers, long));
  /** 💬 the editor's recipe changed as asked (`from`: also looking at that finished run). */
  const revise = (words: string, current: RecipeNow, from?: RunLook) =>
    send((signal) => workflowApi.revise(officeId, words.trim(), current, signal, from));

  async function send<T>(call: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
    running.current?.abort();
    const ctrl = new AbortController();
    running.current = ctrl;
    setBusy(true);
    setError(null);
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          return await call(ctrl.signal);
        } catch (err) {
          // "이미 초안을 그리고 있어요" right after a stop is the stopped run still ending: wait and try again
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

  return { busy, error, ask, draw, revise, stop };
}
