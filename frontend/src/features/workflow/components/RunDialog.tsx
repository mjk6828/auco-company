"use client";

import { useRef, useState } from "react";
import { Modal } from "@/shared/ui";
import { MAX_BLANK_VALUE } from "../model/graph";
import { fieldLabel, guideOf } from "../model/recipe";
import type { FieldGuide } from "../types";

/** ▶ 돌리기 with 채울 칸: fill each `{이름}` (the owner's own words, put into the orders as they are). */
export function RunDialog({
  title,
  blanks,
  fields,
  onRun,
  onClose,
}: {
  title: string;
  blanks: string[];
  /** Each blank's 안내·예시 (the label and placeholder). */
  fields?: Record<string, FieldGuide>;
  onRun: (inputs: Record<string, string>) => Promise<void>;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const empty = blanks.filter((b) => !values[b]?.trim());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current || empty.length) return;
    sending.current = true;
    setBusy(true);
    try {
      await onRun(values);
    } catch (err) {
      setError((err as Error).message);
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal title={`▶ ${title} 돌리기`} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <p className="text-sm text-ink-soft">칸을 채워 주세요. 쓴 글이 직원에게 주는 지시에 그대로 들어가요.</p>
        {blanks.map((b, i) => {
          const example = guideOf(fields, b).example.trim();
          return (
            <label key={b} className="flex flex-col gap-1">
              <span className="label">{fieldLabel(fields, b)}</span>
              <textarea
                className="input min-h-16 text-sm"
                autoFocus={i === 0}
                maxLength={MAX_BLANK_VALUE}
                placeholder={example}
                value={values[b] ?? ""}
                onChange={(e) => setValues({ ...values, [b]: e.target.value })}
              />
              {example && <span className="text-xs text-ink-soft">예: {example}</span>}
            </label>
          );
        })}
        {error && <p className="text-sm text-[#d14b4b]">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || empty.length > 0}>
            {busy ? "출발하는 중…" : "▶ 돌리기"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
