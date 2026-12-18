"use client";

import { useEffect, useRef, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { issuesApi } from "../api";
import { applyIssue, mergeSnapshot } from "../model/board";
import type { Issue, IssueLiveMessage } from "../types";

/** The office's issue board: first load, live updates, and a re-sync after reconnecting. */
export function useIssues(officeId: number) {
  const [issues, setIssues] = useState<Issue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();
  // live updates that arrive while a GET is in flight, re-applied on top of its (older) snapshot
  const during = useRef<Issue[] | null>(null);

  useEffect(() => {
    if (!online) return;
    let stale = false;
    during.current = [];
    issuesApi.list(officeId).then(
      (snapshot) => {
        if (stale) return;
        const live = during.current ?? [];
        during.current = null;
        setIssues(mergeSnapshot(snapshot, live));
        setError(null);
      },
      (err: Error) => {
        if (stale) return;
        during.current = null;
        setError(err.message);
      },
    );
    return () => {
      stale = true;
    };
  }, [online, officeId]);

  useLive<IssueLiveMessage>((m) => {
    if (m.type === "issue" && m.issue.office_id === officeId) {
      during.current?.push(m.issue);
      setIssues((list) => applyIssue(list, m.issue));
    }
  });

  /** Show a change right away (the live message confirms it). */
  function changed(issue: Issue) {
    setIssues((list) => applyIssue(list, issue));
  }

  return { issues, error, changed };
}
