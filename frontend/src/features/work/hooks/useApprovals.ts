"use client";

import { useEffect, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { workApi } from "../api";
import { applyApproval } from "../model/approval";
import type { Approval, WorkLiveMessage } from "../types";

/** Approval requests still waiting in this office: first load, live updates, and a re-sync after reconnecting. */
export function useApprovals(officeId: number) {
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const online = useLiveStatus();

  useEffect(() => {
    if (online) workApi.approvals(officeId).then(setApprovals, () => {});
  }, [online, officeId]);

  useLive<WorkLiveMessage>((m) => {
    if (m.type === "approval" && m.approval.office_id === officeId) {
      setApprovals((list) => applyApproval(list, m.approval));
    }
  });

  /** Take one out right away after deciding (the live message will confirm it). */
  function resolved(id: number) {
    setApprovals((list) => list.filter((a) => a.id !== id));
  }

  return { approvals, resolved };
}
