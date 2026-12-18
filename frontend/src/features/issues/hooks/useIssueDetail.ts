"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkLiveMessage } from "@/features/work";
import { useLive, useLiveStatus } from "@/shared/live";
import { issuesApi } from "../api";
import { applyNote, withHeard } from "../model/board";
import type { IssueDetail, IssueLiveMessage, MeetingNote } from "../types";

const ISSUE_KINDS = new Set(["meeting_open", "meeting_opinion", "meeting_close", "issue", "report"]);

/**
 * One issue with its minutes, tasks and plan progress. Keyed by issue id (the caller re-mounts for another issue).
 * New notes arrive live; the rest is fetched again when the issue or one of its tasks changes.
 */
export function useIssueDetail(issueId: number, officeId: number) {
  const [detail, setDetail] = useState<IssueDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();
  const seq = useRef(0); // only the latest fetch may set the state
  // notes heard live since the latest fetch started: its answer may predate them (or there was no detail yet)
  const heard = useRef<MeetingNote[]>([]);

  const load = useCallback(() => {
    const mine = ++seq.current;
    heard.current = []; // anything heard before now is already saved, so this fetch will have it
    issuesApi.detail(issueId).then(
      (d) => {
        if (mine !== seq.current) return;
        setDetail({ ...d, minutes: withHeard(d.minutes, heard.current) });
        setError(null);
      },
      (err: Error) => {
        if (mine === seq.current) setError(err.message);
      },
    );
  }, [issueId]);

  useEffect(() => {
    if (online) load();
  }, [online, load]);

  // a burst of task changes (a turn ends and the next one is queued) refetches once
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const soon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 150);
  }, [load]);
  useEffect(() => () => clearTimeout(timer.current), []);

  useLive<IssueLiveMessage | WorkLiveMessage>((m) => {
    if (m.type === "meeting_note" && m.note.issue_id === issueId) {
      heard.current = [...heard.current, m.note];
      setDetail((d) => (d ? { ...d, minutes: applyNote(d.minutes, m.note) } : d));
    } else if (m.type === "issue" && m.issue.id === issueId) {
      setDetail((d) => (d ? { ...d, issue: m.issue } : d));
      soon();
    } else if (m.type === "task" && m.task.office_id === officeId && ISSUE_KINDS.has(m.task.kind)) {
      soon();
    }
  });

  return { detail, error, reload: load };
}
