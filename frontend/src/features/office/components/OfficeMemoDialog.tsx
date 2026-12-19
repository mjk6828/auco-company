"use client";

import { useState } from "react";
import { Modal } from "@/shared/ui";
import { officeApi } from "../api";
import { MAX_BLURB } from "../model/divisions";
import { DEFAULT_ICON, MAX_BRIEF } from "../model/kits";
import type { Office } from "../types";

/** 📋 일 메모: the office's icon, one-line goal and the rules every employee follows in every work here. */
export function OfficeMemoDialog({
  office,
  onClose,
  onSaved,
}: {
  office: Office;
  onClose: () => void;
  onSaved: (office: Office) => void;
}) {
  const [icon, setIcon] = useState(office.icon || DEFAULT_ICON);
  const [blurb, setBlurb] = useState(office.blurb ?? "");
  const [brief, setBrief] = useState(office.brief ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(await officeApi.update(office.id, { icon: icon.trim(), blurb, brief }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="📋 일 메모" onClose={onClose} width={540}>
      <form onSubmit={save} className="space-y-4">
        <div className="flex gap-2">
          <div className="w-20 shrink-0">
            <label className="label" htmlFor="memo-icon">아이콘</label>
            <input
              id="memo-icon"
              className="input text-center text-xl"
              value={icon}
              maxLength={8}
              placeholder={DEFAULT_ICON}
              onChange={(e) => setIcon(e.target.value)}
            />
          </div>
          <div className="min-w-0 flex-1">
            <label className="label" htmlFor="memo-goal">한 줄 목표</label>
            <input
              id="memo-goal"
              className="input"
              value={blurb}
              maxLength={MAX_BLURB}
              placeholder="예: 캠핑 블로그 글을 매주 한 편"
              onChange={(e) => setBlurb(e.target.value)}
            />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="memo-brief">늘 지킬 규칙</label>
          <textarea
            id="memo-brief"
            className="input min-h-32 text-sm"
            value={brief}
            maxLength={MAX_BRIEF}
            placeholder={"예: 반말 금지\n1,500자 안팎\n맛집 이름은 굵게"}
            onChange={(e) => setBrief(e.target.value)}
            autoFocus
          />
          <p className="mt-1 text-xs text-ink-soft">
            이 사무실의 모든 직원이 모든 일에서 늘 지키는 규칙이에요. ({brief.length}/{MAX_BRIEF})
          </p>
        </div>
        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>취소</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "저장하는 중…" : "💾 저장"}</button>
        </div>
      </form>
    </Modal>
  );
}
