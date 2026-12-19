"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { divisionsApi } from "../api";
import { applyNote } from "../model/board";
import type { DivisionIssue, DivisionIssueDetail, DivisionLiveMessage, TeamInfo } from "../types";

/** A division's board: its issues, read again whenever one of them (or one of their team issues) moves. */
export function useDivisionIssues(divisionId: number) {
  const [issues, setIssues] = useState<DivisionIssue[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();
  const seq = useRef(0); // only the latest fetch may set the list

  const load = useCallback(() => {
    const mine = ++seq.current;
    divisionsApi.issues(divisionId).then(
      (list) => {
        if (mine !== seq.current) return;
        setIssues(list);
        setError(null);
      },
      (e: Error) => mine === seq.current && setError(e.message),
    );
  }, [divisionId]);

  useEffect(() => {
    if (online) load();
  }, [online, load]);
  useLive<DivisionLiveMessage>((m) => {
    if (m.type === "division_issue" && m.division_id === divisionId) load();
  });

  return { issues, error, reload: load };
}

/** One division issue with its minutes. Keyed by issue id (the caller re-mounts for another). */
export function useDivisionIssue(issueId: number) {
  const [detail, setDetail] = useState<DivisionIssueDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();
  const seq = useRef(0);

  const load = useCallback(() => {
    const mine = ++seq.current;
    divisionsApi.detail(issueId).then(
      (d) => {
        if (mine !== seq.current) return;
        setDetail((old) => ({ ...d, notes: (old?.notes ?? []).reduce(applyNote, d.notes) }));
        setError(null);
      },
      (e: Error) => mine === seq.current && setError(e.message),
    );
  }, [issueId]);

  useEffect(() => {
    if (online) load();
  }, [online, load]);
  useLive<DivisionLiveMessage>((m) => {
    if (m.type === "division_note" && m.note.division_issue_id === issueId) {
      setDetail((d) => (d ? { ...d, notes: applyNote(d.notes, m.note) } : d));
    } else if (m.type === "division_issue" && m.issue_id === issueId) {
      load();
    }
  });

  return { detail, error, reload: load };
}

/** Every office with its staff, for team names, leads and who said what. */
export function useTeams() {
  const [teams, setTeams] = useState<TeamInfo[]>([]);
  useEffect(() => {
    divisionsApi.teams().then(setTeams, () => {});
  }, []);
  return teams;
}
