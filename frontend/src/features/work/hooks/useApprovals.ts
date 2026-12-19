"use client";

import { useEffect, useRef, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { workApi } from "../api";
import { applyApproval, mergeSnapshot } from "../model/approval";
import type { Approval, WorkLiveMessage } from "../types";

/** Approval requests still waiting in this office: first load, live updates, and a re-sync after reconnecting. */
export function useApprovals(officeId: number) {
  const [approvals, setApprovals] = useState<Approval[]>([]);
  // the first snapshot came in: until then an empty list means "not known yet", not "none waiting"
  const [loaded, setLoaded] = useState(false);
  const online = useLiveStatus();
  // live updates that arrive while a GET is in flight, re-applied on top of its (older) snapshot
  const during = useRef<Approval[] | null>(null);

  useEffect(() => {
    if (!online) return;
    let stale = false;
    during.current = [];
    workApi.approvals(officeId).then(
      (snapshot) => {
        if (stale) return;
        const live = during.current ?? [];
        during.current = null;
        setApprovals(mergeSnapshot(snapshot, live));
        setLoaded(true);
      },
      () => {
        if (!stale) during.current = null;
      },
    );
    return () => {
      stale = true;
    };
  }, [online, officeId]);

  useLive<WorkLiveMessage>((m) => {
    if (m.type === "approval" && m.approval.office_id === officeId) {
      during.current?.push(m.approval);
      setApprovals((list) => applyApproval(list, m.approval));
    }
  });

  /** Take one out right away once it is decided or found already closed (the live message confirms it). */
  function resolved(id: number) {
    setApprovals((list) => list.filter((a) => a.id !== id));
  }

  return { approvals, loaded, resolved };
}
