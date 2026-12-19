"use client";

import { useEffect, useState } from "react";
import { workflowApi } from "../api";
import type { PublishPreview } from "../types";

/** 📤 where 올리기 would go for this run, asked once (nothing is sent). Keyed by run id: the caller re-mounts. */
export function usePublishPreview(runId: number) {
  const [preview, setPreview] = useState<PublishPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    workflowApi.publishPreview(runId).then(
      (p) => {
        if (!stale) setPreview(p);
      },
      (err: Error) => {
        if (!stale) setError(err.message);
      },
    );
    return () => {
      stale = true;
    };
  }, [runId]);

  return { preview, error };
}
