"use client";

import { useEffect, useState } from "react";
import { type Division, officeApi } from "@/features/office";

/** 🏢 The division this office belongs to (null: none, or not read yet). */
export function useDivisionOf(divisionId: number | null | undefined) {
  const [division, setDivision] = useState<Division | null>(null);
  useEffect(() => {
    if (divisionId == null) return;
    let live = true;
    officeApi.divisions().then(
      (list) => live && setDivision(list.find((d) => d.id === divisionId) ?? null),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [divisionId]);
  return divisionId == null ? null : division;
}
