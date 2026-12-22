"use client";

import { useEffect, useState } from "react";
import { workflowApi } from "../api";
import type { GrantKind } from "../types";

// fixed while the backend runs: asked once per page (a failed ask is tried again by the next screen that needs it)
let asked: Promise<GrantKind[]> | null = null;

/** 🔑 the app's bundles (empty until they come; an error says why). */
export function useGrantKinds() {
  const [kinds, setKinds] = useState<GrantKind[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    asked ??= workflowApi.grantKinds();
    asked.then(
      (list) => {
        if (!stale) setKinds(list);
      },
      (err: Error) => {
        asked = null;
        if (!stale) setError(err.message);
      },
    );
    return () => {
      stale = true;
    };
  }, []);
  return { kinds, error };
}
