"use client";

import { useEffect, useState } from "react";
import { officeApi } from "../api";
import type { AccessKit } from "../types";

/** 📋 the three 권한 묶음 (fixed in the app: read once). Empty until loaded or if it fails. */
export function useAccess() {
  const [access, setAccess] = useState<AccessKit[]>([]);

  useEffect(() => {
    let alive = true;
    officeApi.access().then(
      (a) => alive && setAccess(a),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, []);

  return access;
}
