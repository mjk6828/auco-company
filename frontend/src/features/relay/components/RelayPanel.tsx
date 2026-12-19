"use client";

import { useState } from "react";
import type { Employee } from "@/features/staff";
import { relayApi } from "../api";
import { STATUS_LABEL, draftFrom, emptyDraft, needsOwner } from "../model/relay";
import type { Relay, RelayDraft } from "../types";
import { RelayDetailView } from "./RelayDetailView";
import { RelayForm } from "./RelayForm";

type View = { kind: "list" } | { kind: "new"; draft: RelayDraft } | { kind: "open"; id: number };

/** 🔗 이어 달리기 (side panel): set up steps, watch them run, hand off, run again. */
export function RelayPanel({
  officeId,
  employees,
  relays,
  error,
  onChanged,
  onClose,
}: {
  officeId: number;
  employees: Employee[];
  relays: Relay[];
  error: string | null;
  onChanged: (relay: Relay) => void;
  onClose: () => void;
}) {
  const [view, setView] = useState<View>({ kind: "list" });
  const ids = employees.map((e) => e.id);
  const open = view.kind === "open" ? relays.find((r) => r.id === view.id) : undefined;

  return (
    <aside className="drawer-in card flex h-full flex-col overflow-hidden">
      <div className="relative flex items-center gap-2 bg-gradient-to-b from-[#e8f4ff] to-white p-4">
        {view.kind !== "list" ? (
          <button className="btn btn-ghost !px-3 !py-1 text-sm" onClick={() => setView({ kind: "list" })} aria-label="이어 달리기 목록으로">
            ← 목록
          </button>
        ) : (
          <span className="text-2xl" aria-hidden>🔗</span>
        )}
        <h2 className="font-display text-xl">이어 달리기</h2>
        <button className="absolute right-3 top-2 text-2xl text-ink-soft hover:text-ink" onClick={onClose} aria-label="닫기">×</button>
      </div>

      <div className="flex-1 overflow-y-auto border-t-2 border-line p-4">
        {view.kind === "new" ? (
          <RelayForm
            employees={employees}
            initial={view.draft}
            onCancel={() => setView({ kind: "list" })}
            onStart={async (draft) => {
              const relay = await relayApi.start(officeId, draft);
              onChanged(relay);
              setView({ kind: "open", id: relay.id });
            }}
          />
        ) : open ? (
          <RelayDetailView
            key={open.id}
            relay={open}
            employees={employees}
            onChanged={onChanged}
            onRunAgain={() => setView({ kind: "new", draft: draftFrom(open, ids) })}
          />
        ) : (
          <div className="space-y-4">
            <button
              className="btn btn-primary w-full"
              onClick={() => setView({ kind: "new", draft: emptyDraft(ids) })}
              disabled={employees.length === 0}
            >
              🏃 새 이어 달리기
            </button>
            {error && <p className="text-sm text-red-500" role="alert">{error}</p>}
            {relays.length === 0 && (
              <p className="rounded-2xl bg-[#eef6ff] p-3 text-sm text-ink-soft">
                {employees.length === 0
                  ? "먼저 직원을 채용해 주세요."
                  : "\"토리가 점검 → 하나가 정리 → 모찌가 문서로\"처럼 순서를 정해 두면, 앞 사람이 끝낼 때마다 결과를 들고 다음 사람에게 넘겨요."}
              </p>
            )}
            <ul className="space-y-2">
              {relays.map((r) => (
                <li key={r.id}>
                  <RelayRow relay={r} employees={employees} onOpen={() => setView({ kind: "open", id: r.id })} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </aside>
  );
}

function RelayRow({ relay, employees, onOpen }: { relay: Relay; employees: Employee[]; onOpen: () => void }) {
  const s = STATUS_LABEL[relay.status];
  return (
    <button
      className={`w-full rounded-2xl border-2 bg-white p-3 text-left transition hover:-translate-y-0.5 ${
        needsOwner(relay) ? "border-[#ffb38a]" : "border-line"
      }`}
      onClick={onOpen}
    >
      <div className="flex items-center gap-2">
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${s.cls}`}>{s.label}</span>
        <span className="truncate font-display">{relay.title}</span>
      </div>
      <p className="mt-1.5 flex flex-wrap items-center gap-1 text-xs text-ink-soft">
        {relay.steps.map((step, i) => {
          const who = employees.find((e) => e.id === step.employee_id);
          const here = i === relay.at && (relay.status === "running" || relay.status === "waiting" || relay.status === "failed");
          return (
            <span key={i} className="flex items-center gap-1">
              {i > 0 && <span aria-hidden>→</span>}
              <span className={here ? "rounded-full bg-[#fff1d6] px-1.5 font-bold text-ink" : ""}>
                {who ? `${who.role_emoji} ${who.name}` : "떠난 직원"}
              </span>
            </span>
          );
        })}
      </p>
    </button>
  );
}
