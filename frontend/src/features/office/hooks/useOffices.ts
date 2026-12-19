"use client";

import { useCallback, useEffect, useState } from "react";
import type { StaffLiveMessage } from "@/features/staff";
import { useLive } from "@/shared/live";
import { officeApi } from "../api";
import type { Division, Health, OfficeSummary } from "../types";

/** Lobby data: all offices with headcount, 🏢 divisions, plus backend/claude health. Refreshes on staff changes. */
export function useOffices() {
  const [offices, setOffices] = useState<OfficeSummary[] | null>(null);
  const [divisions, setDivisions] = useState<Division[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    officeApi.list().then(
      (o) => {
        setOffices(o);
        setError(null);
      },
      (e) => setError(e.message),
    );
    officeApi.divisions().then(setDivisions, () => {});
    officeApi.health().then(setHealth, () => {});
  }, []);

  useEffect(reload, [reload]);
  useLive<StaffLiveMessage>((m) => {
    if (m.type === "employee" || m.type === "employee_removed") reload();
  });

  return { offices, divisions, health, error, reload };
}
