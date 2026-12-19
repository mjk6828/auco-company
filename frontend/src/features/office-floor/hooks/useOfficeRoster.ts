"use client";

import { useEffect, useRef, useState } from "react";
import { officeApi, type Office } from "@/features/office";
import { staffApi, type Employee, type StaffLiveMessage } from "@/features/staff";
import { useLive, useLiveStatus } from "@/shared/live";

/** The office and its employees, kept live. `onRemoved` fires when someone leaves the office. */
export function useOfficeRoster(officeId: number, onRemoved?: (employeeId: number) => void) {
  const [office, setOffice] = useState<Office | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();
  const removed = useRef(onRemoved);
  useEffect(() => {
    removed.current = onRemoved;
  });

  useEffect(() => {
    Promise.all([officeApi.get(officeId), staffApi.list(officeId)]).then(
      ([o, es]) => {
        setOffice(o);
        setEmployees(es);
      },
      (e) => setError(e.message),
    );
  }, [officeId]);

  // re-sync after a reconnect so nothing missed while offline stays stale
  useEffect(() => {
    if (online) staffApi.list(officeId).then(setEmployees, () => {});
  }, [online, officeId]);

  useLive<StaffLiveMessage>((m) => {
    if (m.type === "employee" && m.employee.office_id === officeId) {
      setEmployees((es) => {
        const i = es.findIndex((e) => e.id === m.employee.id);
        if (i === -1) return [...es, m.employee];
        const next = [...es];
        next[i] = m.employee;
        return next;
      });
    } else if (m.type === "employee_removed" && m.office_id === officeId) {
      setEmployees((es) => es.filter((e) => e.id !== m.employee_id));
      removed.current?.(m.employee_id);
    }
  });

  return { office, setOffice, employees, setEmployees, error, online };
}
