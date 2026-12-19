"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkLiveMessage } from "@/features/work";
import { useLive, useLiveStatus } from "@/shared/live";
import { relayApi } from "../api";
import type { RelayDetail, RelayLiveMessage } from "../types";

/**
 * One relay with its step tasks. Keyed by relay id (the caller re-mounts for another relay).
 * Fetched again (once per burst) when the relay or one of its tasks changes.
 */
export function useRelayDetail(relayId: number) {
  const [detail, setDetail] = useState<RelayDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();
  const seq = useRef(0); // only the latest fetch may set the state

  const load = useCallback(() => {
    const mine = ++seq.current;
    relayApi.detail(relayId).then(
      (d) => {
        if (mine !== seq.current) return;
        setDetail(d);
        setError(null);
      },
      (err: Error) => {
        if (mine === seq.current) setError(err.message);
      },
    );
  }, [relayId]);

  useEffect(() => {
    if (online) load();
  }, [online, load]);

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const soon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 150);
  }, [load]);
  useEffect(() => () => clearTimeout(timer.current), []);

  useLive<RelayLiveMessage | WorkLiveMessage>((m) => {
    if (m.type === "relay" && m.relay.id === relayId) {
      setDetail((d) => (d ? { ...d, relay: m.relay } : d));
      soon();
    } else if (m.type === "task" && m.task.relay_id === relayId) {
      soon();
    }
  });

  return { detail, error, reload: load };
}
