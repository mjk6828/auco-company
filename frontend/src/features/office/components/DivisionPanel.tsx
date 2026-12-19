"use client";

import { useState } from "react";
import { DivisionBoard } from "@/features/divisions";
import { officeApi } from "../api";
import { DIVISION_EMOJIS, MAX_BLURB, MAX_DIVISION_NAME, headLabel } from "../model/divisions";
import type { Division, OfficeSummary } from "../types";

/** 🏢 A division's header in the lobby: name, teams, who heads it, and ✏️ to change it. */
export function DivisionHeader({
  division,
  offices,
  onChanged,
}: {
  division: Division;
  offices: OfficeSummary[];
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [board, setBoard] = useState(false);
  const members = offices.filter((o) => o.division_id === division.id);
  const head = headLabel(division, offices);
  return (
    <div className="mb-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-xl">
          {division.emoji} {division.name}
        </h2>
        <span className="text-sm text-ink-soft">팀 {members.length}개</span>
        <span className={`rounded-full px-2 py-0.5 text-xs ${head.warn ? "bg-[#fff4d6] text-[#b58300]" : "bg-white text-ink-soft"}`}>
          👑👑 본부장: {head.text}
        </span>
        <button className="btn btn-primary !px-3 !py-1 text-sm" onClick={() => setBoard(true)} title="여러 팀이 같이 할 일을 올려요">
          📋 본부 이슈
        </button>
        <button className="btn btn-ghost !px-3 !py-1 text-sm" onClick={() => setEditing((v) => !v)}>
          {editing ? "닫기" : "✏️ 본부 설정"}
        </button>
      </div>
      {board && <DivisionBoard division={division} onClose={() => setBoard(false)} />}
      {editing && (
        <DivisionForm
          division={division}
          members={members}
          onDone={() => {
            setEditing(false);
            onChanged();
          }}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}

function DivisionForm({
  division,
  members,
  onDone,
  onChanged,
}: {
  division: Division;
  members: OfficeSummary[];
  onDone: () => void;
  onChanged: () => void;
}) {
  const [name, setName] = useState(division.name);
  const [emoji, setEmoji] = useState(division.emoji);
  const [picked, setHead] = useState<number | null>(division.head_office_id);
  const head = members.some((o) => o.id === picked) ? picked : null; // a team moved out meanwhile is no head
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function run(call: () => Promise<unknown>, done = true) {
    setBusy(true);
    setError(null);
    try {
      await call();
      if (done) onDone();
      else onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card mt-2 space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1">
          <span className="label">이름</span>
          <input className="input !w-48" value={name} maxLength={MAX_DIVISION_NAME} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="space-y-1">
          <span className="label">이모지</span>
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="본부 이모지">
            {DIVISION_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                role="radio"
                aria-checked={emoji === em}
                className={`rounded-xl border-2 px-1.5 text-lg ${emoji === em ? "border-brand bg-[#fff1ec]" : "border-transparent"}`}
                onClick={() => setEmoji(em)}
              >
                {em}
              </button>
            ))}
          </div>
        </div>
      </div>
      <label className="block space-y-1">
        <span className="label">👑👑 본부장 팀 (그 팀의 👑 팀장이 본부 일을 맡아요)</span>
        <select
          className="input !w-auto"
          value={head ?? ""}
          onChange={(e) => setHead(e.target.value ? Number(e.target.value) : null)}
        >
          <option value="">아직 안 정함</option>
          {members.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
              {o.employees.some((e) => e.is_lead) ? "" : " (팀장 없음)"}
            </option>
          ))}
        </select>
      </label>
      {members.length > 0 && (
        <div className="space-y-1.5">
          <span className="label">팀 소개 (본부 회의에서 다른 팀장들에게 보여요)</span>
          {members.map((o) => (
            <BlurbRow key={o.id} office={o} onSaved={onChanged} />
          ))}
        </div>
      )}
      {error && <p className="text-red-500">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {confirmDelete ? (
          <span className="flex items-center gap-2">
            본부만 없애요. 팀 사무실은 그대로 남아요.
            <button className="btn btn-danger !py-1" disabled={busy} onClick={() => run(() => officeApi.removeDivision(division.id))}>
              없애기
            </button>
            <button className="btn btn-ghost !py-1" onClick={() => setConfirmDelete(false)}>아니요</button>
          </span>
        ) : (
          <button className="text-ink-soft hover:text-[#d14b4b]" onClick={() => setConfirmDelete(true)}>🗑 본부 없애기</button>
        )}
        <button
          className="btn btn-primary !py-1"
          disabled={busy || !name.trim()}
          onClick={() => run(() => officeApi.updateDivision(division.id, { name, emoji, head_office_id: head }))}
        >
          저장
        </button>
      </div>
    </div>
  );
}

function BlurbRow({ office, onSaved }: { office: OfficeSummary; onSaved: () => void }) {
  const [text, setText] = useState(office.blurb ?? "");
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const changed = text !== (office.blurb ?? "");

  async function save() {
    setState("saving");
    setError(null);
    try {
      await officeApi.describe(office.id, text);
      setState("saved");
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setState("idle");
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-24 shrink-0 truncate font-bold">{office.name}</span>
      <input
        className="input !w-auto min-w-0 flex-1 !py-1"
        value={text}
        maxLength={MAX_BLURB}
        placeholder="예: 쇼핑몰 결제·주문을 맡아요"
        onChange={(e) => {
          setText(e.target.value);
          setState("idle");
        }}
        aria-label={`${office.name} 소개`}
      />
      <button className="btn btn-ghost !px-3 !py-1" disabled={!changed || state === "saving"} onClick={save}>
        {state === "saved" && !changed ? "✓" : "저장"}
      </button>
      {error && <span className="w-full text-xs text-red-500">{error}</span>}
    </div>
  );
}

/** ＋ 본부 만들기 (inline). */
export function NewDivision({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await officeApi.createDivision({ name, emoji: "🏢" });
      setName("");
      setOpen(false);
      onCreated();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <button className="btn btn-ghost" onClick={() => setOpen(true)} title="여러 팀을 묶어 같이 일하게 해요">
        🏢 본부 만들기
      </button>
    );
  return (
    <form onSubmit={create} className="flex flex-wrap items-center gap-2">
      <input
        className="input !w-48 !py-1"
        value={name}
        maxLength={MAX_DIVISION_NAME}
        onChange={(e) => setName(e.target.value)}
        placeholder="본부 이름 (예: 본업)"
        aria-label="본부 이름"
        autoFocus
      />
      <button className="btn btn-primary !py-1" disabled={busy || !name.trim()}>만들기</button>
      <button type="button" className="btn btn-ghost !py-1" onClick={() => setOpen(false)}>취소</button>
      {error && <span className="text-sm text-red-500">{error}</span>}
    </form>
  );
}

/** The office card's 🏢 picker: which division it belongs to. Clicks stay out of the card's link. */
export function DivisionPicker({
  office,
  divisions,
  onMoved,
}: {
  office: OfficeSummary;
  divisions: Division[];
  onMoved: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  if (divisions.length === 0) return null;
  return (
    <span className="mt-1 flex items-center gap-1 text-xs text-ink-soft" onClick={(e) => e.preventDefault()}>
      🏢
      <select
        className="rounded-lg border border-line bg-white px-1 py-0.5"
        value={office.division_id ?? ""}
        aria-label={`${office.name}의 본부`}
        onChange={async (e) => {
          setError(null);
          try {
            await officeApi.move(office.id, e.target.value ? Number(e.target.value) : null);
            onMoved();
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        <option value="">본부 없음</option>
        {divisions.map((d) => (
          <option key={d.id} value={d.id}>
            {d.emoji} {d.name}
          </option>
        ))}
      </select>
      {error && <span className="text-red-500">{error}</span>}
    </span>
  );
}
