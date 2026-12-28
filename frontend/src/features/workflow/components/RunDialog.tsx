"use client";

import { useRef, useState } from "react";
import { Modal } from "@/shared/ui";
import { fieldLabel, guideOf, valueLength, valueLimit } from "../model/recipe";
import type { FieldGuide } from "../types";
import { AUTO_LABEL } from "./StartOther";

/** ▶ 돌리기 with 채울 칸: fill each `{이름}` (the owner's own words, put into the orders as they are). */
export function RunDialog({
  title,
  blanks,
  fields,
  auto = null,
  onRun,
  onClose,
}: {
  title: string;
  blanks: string[];
  /** Each blank's 안내·예시 (the label and placeholder). */
  fields?: Record<string, FieldGuide>;
  /** ⭐ what the recipe says about picking (null: it has no 🙋 step). */
  auto?: boolean | null;
  onRun: (inputs: Record<string, string>, autoPick?: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(blanks.map((b) => [b, ""])));
  const [autoPick, setAutoPick] = useState(auto);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const empty = blanks.filter((b) => !values[b]?.trim());
  const over = blanks.filter((b) => valueLength(values[b]) > valueLimit(fields, b));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current || empty.length || over.length) return;
    sending.current = true;
    setBusy(true);
    try {
      await onRun(values, autoPick === null || autoPick === auto ? undefined : autoPick);
    } catch (err) {
      setError((err as Error).message);
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal title={`▶ ${title} 돌리기`} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <p className="text-sm text-ink-soft">칸을 채워 주세요. 쓴 글이 직원에게 주는 지시에 그대로 들어가요(📄 긴 칸은 참고 자료로 따로 붙어요).</p>
        {blanks.map((b, i) => {
          const { example: sample, long } = guideOf(fields, b);
          const example = sample.trim();
          const count = valueLength(values[b]);
          return (
            <label key={b} className="flex flex-col gap-1">
              <span className="label">{fieldLabel(fields, b)}</span>
              <textarea
                className={`input text-sm ${long ? "min-h-48" : "min-h-16"}`}
                autoFocus={i === 0}
                // a pasted text must not be cut off silently: a 긴 칸 counts instead
                maxLength={long ? undefined : valueLimit(fields, b)}
                placeholder={example}
                value={values[b] ?? ""}
                onChange={(e) => setValues({ ...values, [b]: e.target.value })}
              />
              {long && (
                <span className={`text-xs ${over.includes(b) ? "text-[#d14b4b]" : "text-ink-soft"}`}>
                  📄 {count.toLocaleString()} / {valueLimit(fields, b).toLocaleString()}자
                  {over.includes(b) && " · 너무 길어요. 줄여 주세요."}
                </span>
              )}
              {example && <span className="text-xs text-ink-soft">예: {example}</span>}
            </label>
          );
        })}
        {autoPick !== null && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={autoPick} onChange={(e) => setAutoPick(e.target.checked)} />
            {AUTO_LABEL}
          </label>
        )}
        {error && <p className="text-sm text-[#d14b4b]">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || empty.length > 0 || over.length > 0}>
            {busy ? "출발하는 중…" : "▶ 돌리기"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
