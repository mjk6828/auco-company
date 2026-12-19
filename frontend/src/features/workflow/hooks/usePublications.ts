"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { workflowApi } from "../api";
import type { PublishRecord, Workflow, WorkflowLiveMessage } from "../types";

/**
 * 📤 a recipe's publishing record and the 🤖 suggestion. Only for a recipe that goes somewhere (has a target).
 * Fetched again (once per burst) when the recipe changes or one of its runs does, when a try is
 * recorded (`publication`, e.g. 🤖 by itself), and by `reload` after 📤 올리기.
 */
export function usePublications(workflow: Pick<Workflow, "id" | "version" | "publish_to"> | null | undefined) {
  const [record, setRecord] = useState<(PublishRecord & { of: number }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();
  const id = workflow?.id ?? null;
  const wanted = !!workflow?.publish_to;
  const version = workflow?.version ?? 0;
  const seq = useRef(0);

  const load = useCallback(() => {
    if (id === null || !wanted) return;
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
  }, [id, wanted]);

  useEffect(() => {
    if (online) load();
  }, [online, load, version]);

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const soon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 300);
  }, [load]);
  useEffect(() => () => clearTimeout(timer.current), []);

  useLive<WorkflowLiveMessage>((m) => {
    if (id === null) return;
    if ((m.type === "run" && m.run.workflow_id === id) || (m.type === "publication" && m.publication.workflow_id === id)) soon();
  });

  // a record of another recipe (the card was reused) or of a recipe that no longer goes anywhere isn't shown
  const shown = record && record.of === id && wanted ? record : null;
  return { record: shown, error, reload: load };
}
