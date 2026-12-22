"use client";

import { useState } from "react";
import { Modal } from "@/shared/ui";
import { usageApi } from "../api";
import { useUsageSummary } from "../hooks/useUsage";
import { dayBars, kindLook, money, pair, readAlert, resetsAt, shareOf, tokens, windowName } from "../model/format";
import type { UsageRow, UsageSummary } from "../types";

type Tab = "employees" | "kinds" | "recipes" | "offices";
const PERIODS = [
  { days: 1, label: "오늘" },
  { days: 7, label: "7일" },
  { days: 30, label: "30일" },
];
const ESTIMATE_NOTE = "어림값은 API 요금 기준이에요. 구독은 따로 청구되지 않고, 구독의 사용 한도에 들어가요.";

/** 💰 사용량: one office (or every office, from the lobby) over today / 7 / 30 days. Numbers and our labels only. */
export function UsageDialog({
  officeId,
  initialDays,
  onAlertSaved,
  onClose,
}: {
  officeId: number | null;
  initialDays: number;
  /** the alert changed: whoever shows ⚠️ outside this window loads again */
  onAlertSaved?: () => void;
  onClose: () => void;
}) {
  const [days, setDays] = useState(initialDays);
  const [tab, setTab] = useState<Tab>(officeId === null ? "offices" : "employees");
  const { summary, loading, error, reload } = useUsageSummary(officeId, days);

  const tabs: { key: Tab; label: string }[] = [
    ...(officeId === null ? [{ key: "offices" as Tab, label: "🏢 사무실별" }] : []),
    { key: "employees", label: "👤 직원별" },
    { key: "kinds", label: "🧩 일 종류별" },
    { key: "recipes", label: "📋 레시피별" },
  ];

  return (
    <Modal title={officeId === null ? "💰 모든 사무실 사용량" : "💰 사용량"} onClose={onClose} width={620}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {PERIODS.map((p) => (
            <button
              key={p.days}
              type="button"
              className={`rounded-full px-3 py-1 text-sm ${days === p.days ? "bg-brand text-white" : "bg-[#f4efe6] hover:bg-[#ece4d6]"}`}
              aria-pressed={days === p.days}
              onClick={() => setDays(p.days)}
            >
              {p.label}
            </button>
          ))}
          {loading && summary && <span className="text-xs text-ink-soft">불러오는 중…</span>}
          {summary && summary.limits.length > 0 && <Limits summary={summary} />}
        </div>

        {error && <p className="text-sm text-[#c24a4a]">{error}</p>}
        {!summary ? (
          !error && <p className="text-sm text-ink-soft">불러오는 중…</p>
        ) : (
          <>
            <section>
              <div className="font-display text-2xl">{pair(summary.total)}</div>
              <p className="text-xs text-ink-soft">
                claude를 {summary.total.count}번 불렀어요 · 입력 {tokens(summary.total.input_tokens)} · 출력{" "}
                {tokens(summary.total.output_tokens)} · 캐시 쓰기 {tokens(summary.total.cache_write_tokens)} · 캐시 읽기{" "}
                {tokens(summary.total.cache_read_tokens)}
              </p>
              <p className="mt-1 text-[11px] text-ink-soft">{ESTIMATE_NOTE}</p>
              {summary.total.inexact > 0 && (
                <p className="mt-1 text-[11px] text-ink-soft">
                  ⏹ 취소·중단된 {summary.total.inexact}번은 그때까지 쓴 만큼만 셌어요(어림값 없음).
                </p>
              )}
            </section>

            {days > 1 && <Bars summary={summary} />}

            <section>
              <div className="mb-2 flex flex-wrap gap-1">
                {tabs.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    className={`rounded-xl px-3 py-1 text-sm ${tab === t.key ? "bg-white shadow-sm ring-2 ring-[#ffd9a8]" : "text-ink-soft hover:bg-[#f4efe6]"}`}
                    aria-pressed={tab === t.key}
                    onClick={() => setTab(t.key)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <Rows rows={summary[tab]} kinds={tab === "kinds"} />
            </section>

            {summary.top.length > 0 && (
              <section>
                <h3 className="mb-1 font-display">🏆 많이 쓴 것</h3>
                <ol className="flex flex-col gap-1 text-sm">
                  {summary.top.map((x, i) => (
                    <li key={`${x.run_id ?? ""}-${x.task_id ?? ""}-${i}`} className="flex items-baseline gap-2">
                      <span className="w-5 text-ink-soft">{i + 1}.</span>
                      <span className="min-w-0 flex-1 truncate">
                        {x.label}
                        {x.detail && <span className="text-ink-soft"> — {x.detail}</span>}
                      </span>
                      <span className="shrink-0 text-xs text-ink-soft">{pair(x.totals)}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            <AlertSetting
              summary={summary}
              onSaved={() => {
                reload();
                onAlertSaved?.();
              }}
            />
          </>
        )}
      </div>
    </Modal>
  );
}

function Limits({ summary }: { summary: UsageSummary }) {
  return (
    <span
      className="ml-auto rounded-full bg-[#eef7ff] px-3 py-1 text-xs"
      title="claude가 마지막으로 알려 준 구독 한도 사용 비율이에요. 앱을 다시 켜면 다음 실행까지 몰라요."
    >
      🔋 구독 한도{" "}
      {summary.limits.map((w, i) => (
        <span key={w.name}>
          {i > 0 && " · "}
          {windowName(w.name)} {Math.round(w.used * 100)}%
          {w.resets_at && <span className="text-ink-soft"> ({resetsAt(w.resets_at)}에 다시)</span>}
        </span>
      ))}
    </span>
  );
}

function Bars({ summary }: { summary: UsageSummary }) {
  const bars = dayBars(summary.days);
  const kinds = Array.from(new Set(bars.flatMap((b) => b.parts.map((p) => p.kind))));
  return (
    <section>
      <div className="flex h-28 items-end gap-[2px] rounded-xl bg-[#fbf8f2] p-2" role="img" aria-label="하루별 어림값">
        {bars.map((b) => (
          <div
            key={b.date}
            className="flex h-full min-w-0 flex-1 flex-col-reverse"
            title={`${b.label} ${money(b.total)}`}
          >
            {b.parts.map((p) => (
              <div key={p.kind} style={{ height: `${p.share * 100}%`, background: kindLook(p.kind).color }} />
            ))}
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-ink-soft">
        <span>{bars[0]?.label}</span>
        <span>{bars[bars.length - 1]?.label}</span>
      </div>
      {kinds.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-2 text-[11px]">
          {kinds.map((k) => (
            <span key={k} className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-sm" style={{ background: kindLook(k).color }} />
              {kindLook(k).label}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

function Rows({ rows, kinds }: { rows: UsageRow[]; kinds: boolean }) {
  if (rows.length === 0) return <p className="text-sm text-ink-soft">이 기간엔 없어요.</p>;
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {rows.map((r) => (
        <li key={r.key} className="flex items-center gap-2">
          <span className="w-36 shrink-0 truncate" title={r.label}>
            {kinds ? kindLook(r.key).label : r.label}
          </span>
          <span className="h-2 min-w-0 flex-1 rounded-full bg-[#f1ece3]">
            <span
              className="block h-2 rounded-full"
              style={{
                width: `${Math.max(2, shareOf(r.totals.cost_usd, rows) * 100)}%`,
                background: kinds ? kindLook(r.key).color : "#ffc98a",
              }}
            />
          </span>
          <span className="w-44 shrink-0 text-right text-xs text-ink-soft">
            {pair(r.totals)} · {r.totals.count}번
          </span>
        </li>
      ))}
    </ul>
  );
}

function AlertSetting({ summary, onSaved }: { summary: UsageSummary; onSaved: () => void }) {
  const { alert } = summary;
  const [text, setText] = useState(alert.daily_usd === null ? "" : String(alert.daily_usd));
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const read = readAlert(text);
    if (!read.ok) return setNote("$0.01–$1,000 사이 숫자로 적어 주세요(끄려면 비워 두세요).");
    setBusy(true);
    try {
      const saved = await usageApi.setAlert(read.value);
      setText(saved.daily_usd === null ? "" : String(saved.daily_usd)); // as stored (rounded)
      setNote(read.value === null ? "알림을 껐어요." : `오늘 어림값이 ${money(read.value)}를 넘으면 알려 줄게요.`);
      onSaved();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl bg-[#fbf8f2] p-3 text-sm">
      <h3 className="font-display">⚙️ 하루 알림</h3>
      <p className="text-xs text-ink-soft">
        모든 사무실의 오늘 어림값이 이만큼을 넘으면 💰 칩이 ⚠️로 바뀌고, 🔔 승인 알림을 켠 브라우저엔 하루 한 번 알려요.
        일은 멈추지 않아요. 오늘 지금까지 {money(alert.today_cost_usd)}.
      </p>
      <div className="mt-2 flex items-center gap-2">
        <span>$</span>
        <input
          className="input w-28"
          inputMode="decimal"
          placeholder="끔"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="하루 알림 금액(달러)"
        />
        <button type="button" className="btn btn-ghost shrink-0 whitespace-nowrap" disabled={busy} onClick={save}>
          저장
        </button>
        {alert.over && <span className="whitespace-nowrap text-xs text-[#c26a1a]">⚠️ 오늘 넘었어요</span>}
      </div>
      {note && <p className="mt-1 text-xs">{note}</p>}
    </section>
  );
}
