"use client";

import { useState } from "react";
import { useUsageSummary } from "../hooks/useUsage";
import { useUsageAlertNotice } from "../hooks/useUsageAlertNotice";
import { money, pair } from "../model/format";
import { UsageDialog } from "./UsageDialog";

/** 💰 the head of an office (today) or the lobby (this week, every office): a chip that opens the usage window. */
export function UsageChip({ officeId, days }: { officeId: number | null; days: 1 | 7 }) {
  const { summary } = useUsageSummary(officeId, days);
  const [open, setOpen] = useState(false);
  useUsageAlertNotice(summary?.alert ?? null);
  const over = !!summary?.alert.over;
  const period = days === 1 ? "오늘" : "이번 주";
  return (
    <>
      <button
        type="button"
        className={`flex items-center gap-1 rounded-full px-3 py-1 text-sm shadow-sm hover:-translate-y-0.5 ${
          over ? "border-2 border-[#ffb36e] bg-[#fff3e4]" : "bg-white"
        }`}
        onClick={() => setOpen(true)}
        title={
          summary
            ? `${period} ${pair(summary.total)}${over ? ` — 오늘 알림 금액 ${money(summary.alert.daily_usd ?? 0)}를 넘었어요` : ""}`
            : "claude를 얼마나 썼는지 봐요"
        }
      >
        {over ? "⚠️" : "💰"} {period} {summary ? money(summary.total.cost_usd) : "…"}
      </button>
      {open && <UsageDialog officeId={officeId} initialDays={days} onClose={() => setOpen(false)} />}
    </>
  );
}
