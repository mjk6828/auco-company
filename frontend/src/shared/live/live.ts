"use client";

import { useEffect, useRef, useState } from "react";
import { API_URL } from "@/shared/api";

/**
 * Every server message has a `type` discriminator. The concrete unions live in the
 * features that own them (e.g. staff's StaffLiveMessage, work's WorkLiveMessage);
 * shared stays domain-free and only knows the envelope.
 */
export type LiveEnvelope = { type: string };

type Listener = (msg: LiveEnvelope) => void;

// One shared WebSocket for the whole app, reconnecting with backoff.
const listeners = new Set<Listener>();
const statusListeners = new Set<(up: boolean) => void>();
let socket: WebSocket | null = null;
let connected = false;
let retry = 0;
let pingTimer: ReturnType<typeof setInterval> | undefined;

function setConnected(up: boolean) {
  connected = up;
  statusListeners.forEach((l) => l(up));
}

function open() {
  if (socket || typeof window === "undefined") return;
  const ws = new WebSocket(API_URL.replace(/^http/, "ws") + "/ws");
  socket = ws;
  ws.onopen = () => {
    retry = 0;
    setConnected(true);
    pingTimer = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send("ping"), 20_000);
  };
  ws.onmessage = (e) => {
    try {
      const msg: unknown = JSON.parse(e.data);
      if (msg && typeof msg === "object" && "type" in msg && typeof msg.type === "string") {
        listeners.forEach((l) => l(msg as LiveEnvelope));
      }
    } catch {}
  };
  ws.onclose = () => {
    clearInterval(pingTimer);
    socket = null;
    setConnected(false);
    if (listeners.size || statusListeners.size) {
      setTimeout(open, Math.min(1000 * 2 ** retry++, 10_000));
    }
  };
}

/**
 * Subscribe to live server events. The latest handler is always used.
 * `M` is the message union the caller understands; the server contract guarantees the shape
 * for each `type`, so callers must switch on `type` and ignore ones they don't know.
 */
export function useLive<M extends LiveEnvelope = LiveEnvelope>(handler: (msg: M) => void) {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    const l: Listener = (m) => ref.current(m as M);
    listeners.add(l);
    open();
    return () => {
      listeners.delete(l);
    };
  }, []);
}

export function useLiveStatus() {
  const [up, setUp] = useState(connected);
  useEffect(() => {
    statusListeners.add(setUp);
    open();
    return () => {
      statusListeners.delete(setUp);
    };
  }, []);
  return up;
}
