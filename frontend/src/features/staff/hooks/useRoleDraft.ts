"use client";

import { useEffect, useRef, useState } from "react";
import { roleApi } from "../api";
import type { RoleDraft } from "../types";

/** ✨ AI로 채우기: one draft request at a time. Cancelling (or closing the dialog) aborts it: the server then stops claude. */
export function useRoleDraft() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);

  useEffect(() => () => running.current?.abort(), []);

  async function write(name: string, about: string): Promise<RoleDraft | null> {
    running.current?.abort();
    const ctrl = new AbortController();
    running.current = ctrl;
    setBusy(true);
    setError(null);
    try {
      return await roleApi.draft(name, about, ctrl.signal);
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

  function cancel() {
    running.current?.abort();
    running.current = null;
    setBusy(false);
  }

  return { busy, error, write, cancel };
}
