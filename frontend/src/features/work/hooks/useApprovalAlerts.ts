"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { type NotifyState, askNotice, freshAsks, notifyState, titleWithAsks } from "../model/alerts";
import type { Approval } from "../types";

const KEY = "auco-approval-notify";
const CHANGED = "auco-notify-changed";

let memoryWanted = false; // when storage is blocked the choice holds until reload

function wanted(): boolean {
  try {
    return localStorage.getItem(KEY) === "on" || memoryWanted;
  } catch {
    return memoryWanted;
  }
}

function supported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

function subscribe(fn: () => void) {
  window.addEventListener(CHANGED, fn);
  window.addEventListener("storage", fn); // another tab
  window.addEventListener("focus", fn); // permission changed in the browser's site settings
  return () => {
    window.removeEventListener(CHANGED, fn);
    window.removeEventListener("storage", fn);
    window.removeEventListener("focus", fn);
  };
}

function current(): NotifyState {
  return notifyState(supported(), supported() ? Notification.permission : "default", wanted());
}

function save(on: boolean) {
  memoryWanted = on;
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {}
  window.dispatchEvent(new Event(CHANGED));
}

/** 🔔 승인 알림: whether it is on, and a toggle (turning on asks the browser's permission). */
export function useNotifySetting(): [NotifyState, () => void] {
  const state = useSyncExternalStore(subscribe, current, () => "off" as NotifyState);
  function toggle() {
    if (state === "on") return save(false);
    if (!supported() || Notification.permission === "denied") return;
    if (Notification.permission === "granted") return save(true);
    Promise.resolve(Notification.requestPermission()).then(
      (p) => save(p === "granted"),
      () => save(false),
    );
  }
  return [state, toggle];
}

/**
 * While mounted: the tab title shows how many approvals wait (🙋N), and with 🔔 on a new request raises a
 * browser notification when this tab is not being looked at. Requests already waiting on arrival only count.
 */
export function useApprovalAlerts(approvals: Approval[], loaded: boolean, nameOf: (employeeId: number) => string) {
  const [notify] = useNotifySetting();
  const base = useRef<string | null>(null);
  const seen = useRef<Set<number> | null>(null);

  const count = approvals.length;
  useEffect(() => {
    base.current ??= document.title;
    document.title = titleWithAsks(base.current, count);
  }, [count]);
  useEffect(
    () => () => {
      if (base.current !== null) document.title = base.current;
    },
    [],
  );

  useEffect(() => {
    if (!loaded) return; // the list is not known yet
    if (seen.current === null) {
      seen.current = new Set(approvals.map((a) => a.id)); // already waiting when the page opened
      return;
    }
    const fresh = freshAsks(seen.current, approvals);
    if (notify !== "on" || !document.hidden) return;
    for (const a of fresh) {
      const { title, body } = askNotice(a, nameOf(a.employee_id));
      try {
        const n = new Notification(title, { body, tag: `auco-approval-${a.id}` });
        n.onclick = () => {
          window.focus();
          n.close();
        };
      } catch {} // some browsers only allow notifications from a service worker
    }
  }, [approvals, loaded, notify, nameOf]);
}
