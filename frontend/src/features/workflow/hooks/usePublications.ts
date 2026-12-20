"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { workflowApi } from "../api";
import type { PublishRecord, WorkflowLiveMessage } from "../types";

/**
 * 📤 a recipe's publishing record and the 🤖 suggestion (null id: nothing is fetched; the caller decides when it is
 * worth asking). Fetched again (once per burst) when the recipe changes or one of its runs does, when a try is
 * recorded (`publication`, e.g. 🤖 by itself), and by `reload` after 📤 올리기.
 */
export function usePublications(id: number | null, version = 0) {
  const [record, setRecord] = useState<(PublishRecord & { of: number }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(() => {
    if (id === null) return;
    const mine = ++seq.current;
    workflowApi.publications(id).then(
      (r) => {
        if (mine !== seq.current) return;
        setRecord({ ...r, of: id });
        setError(null);
      },
      (err: Error) => {
        if (mine === seq.current) setError(err.message);
      },
    );
  }, [id]);

  // another recipe (or none): a pending refetch and an answer still on its way are for the old one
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

  const soon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 300);
  }, [load]);
  useEffect(() => () => clearTimeout(timer.current), []);

  useLive<WorkflowLiveMessage>((m) => {
    if (id === null) return;
    if ((m.type === "run" && m.run.workflow_id === id) || (m.type === "publication" && m.publication.workflow_id === id)) soon();
  });

  // a record of another recipe (the card was reused) isn't shown
  const shown = record && record.of === id ? record : null;
  return { record: shown, error, reload: load };
}
