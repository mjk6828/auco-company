"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { workflowApi } from "../api";
import type { Readiness, WorkflowLiveMessage } from "../types";

/**
 * 🧪 where a recipe's recent runs asked (null id: nothing is fetched). Fetched again when the recipe changes
 * (`version`: its grants may cover more now), when one of its runs ends (once per burst), and by `reload`.
 */
export function useReadiness(id: number | null, version = 0) {
  const [readiness, setReadiness] = useState<(Readiness & { of: number }) | null>(null);
  // kept with the recipe it is about: another recipe's failure is not this one's
  const [error, setError] = useState<{ of: number; message: string } | null>(null);
  const online = useLiveStatus();
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(() => {
    if (id === null) return;
    const mine = ++seq.current;
    workflowApi.readiness(id).then(
      (r) => {
        if (mine !== seq.current) return;
        setReadiness({ ...r, of: id });
        setError(null);
      },
      (err: Error) => {
        if (mine === seq.current) setError({ of: id, message: err.message });
      },
    );
  }, [id]);

  // another recipe (or none): a pending refetch and an answer on its way are for the old one
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      seq.current++;
    },
    [id],
  );

  useEffect(() => {
    if (online) load();
  }, [online, load, version]);

  useEffect(() => () => clearTimeout(timer.current), []);

  useLive<WorkflowLiveMessage>((m) => {
    if (id === null || m.type !== "run" || m.run.workflow_id !== id) return;
    if (m.run.status === "running" || m.run.status === "waiting") return; // only a finished run adds to it
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 500);
  });

  const shown = readiness && readiness.of === id ? readiness : null;
  return { readiness: shown, error: error && error.of === id ? error.message : null, reload: load };
}
