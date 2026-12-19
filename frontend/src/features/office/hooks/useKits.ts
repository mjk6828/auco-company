"use client";

import { useEffect, useState } from "react";
import { officeApi } from "../api";
import type { Kit } from "../types";

/** 🎁 the kits the app ships with (read once: they are files in the app, they don't change while it runs). */
export function useKits() {
  const [kits, setKits] = useState<Kit[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    officeApi.kits().then(
      (k) => alive && setKits(k),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, []);

  return { kits, error };
}
