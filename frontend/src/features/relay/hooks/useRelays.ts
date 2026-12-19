"use client";

import { useEffect, useRef, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { relayApi } from "../api";
import { applyRelay, mergeSnapshot } from "../model/relay";
import type { Relay, RelayLiveMessage } from "../types";

/** The office's latest relays: first load, live updates, and a re-sync after reconnecting. */
export function useRelays(officeId: number) {
  const [relays, setRelays] = useState<Relay[]>([]);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();
  // live updates that arrive while a GET is in flight, re-applied on top of its (older) snapshot
  const during = useRef<Relay[] | null>(null);

  useEffect(() => {
    if (!online) return;
    let stale = false;
    during.current = [];
    relayApi.list(officeId).then(
      (snapshot) => {
        if (stale) return;
        const live = during.current ?? [];
        during.current = null;
        setRelays(mergeSnapshot(snapshot, live));
        setError(null);
      },
      (err: Error) => {
        if (stale) return;
        during.current = null;
        setError(err.message);
      },
    );
    return () => {
      stale = true;
    };
  }, [online, officeId]);

  useLive<RelayLiveMessage>((m) => {
    if (m.type === "relay" && m.relay.office_id === officeId) {
      during.current?.push(m.relay);
      setRelays((list) => applyRelay(list, m.relay));
    }
  });

  /** Show a change right away (the live message confirms it). */
  function changed(relay: Relay) {
    during.current?.push(relay);
    setRelays((list) => applyRelay(list, relay));
  }

  return { relays, error, changed };
}
