"use client";

import { useEffect, useState } from "react";
import { officeApi } from "../api";
import type { FolderListing } from "../types";

type Result = { key: string; listing?: FolderListing; error?: string };

/**
 * Loads one folder level; `path === null` means the home folder.
 * On error the last good listing stays on screen, with the error next to it.
 */
export function useFolderListing(path: string | null, hidden: boolean) {
  const key = `${path ?? "~"}|${hidden}`;
  const [result, setResult] = useState<Result | null>(null);
  const [lastGood, setLastGood] = useState<FolderListing | null>(null);

  useEffect(() => {
    let alive = true;
    officeApi.folders(path, hidden).then(
      (listing) => {
        if (!alive) return;
        setResult({ key, listing });
        setLastGood(listing);
      },
      (e: Error) => alive && setResult({ key, error: e.message }),
    );
    return () => {
      alive = false;
    };
  }, [key, path, hidden]);

  const settled = result?.key === key;
  return {
    listing: settled && result?.listing ? result.listing : lastGood,
    error: settled ? (result?.error ?? null) : null,
    loading: !settled,
  };
}
