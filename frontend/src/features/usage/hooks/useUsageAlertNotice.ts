"use client";

import { useEffect } from "react";
import { useNotifySetting } from "@/features/work";
import { alertKey, money } from "../model/format";
import type { UsageAlert } from "../types";

/** 💰 with 🔔 on: once a (local) day, a browser notification when today's estimate passes the alert. */
export function useUsageAlertNotice(alert: UsageAlert | null) {
  const [notify] = useNotifySetting();
  const over = !!alert?.over;
  const limit = alert?.daily_usd ?? null;
  useEffect(() => {
    if (!over || limit === null || notify !== "on") return;
    const key = alertKey();
    try {
      if (localStorage.getItem(key)) return;
    } catch {
      return; // no storage: better none than one on every refresh
    }
    try {
      new Notification("💰 사용량 알림", { body: `오늘 어림값이 ${money(limit)}를 넘었어요.`, tag: "auco-usage-alert" });
      localStorage.setItem(key, "1"); // only once one was shown
    } catch {}
  }, [over, limit, notify]);
}
