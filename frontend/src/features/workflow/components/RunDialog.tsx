"use client";

import { useRef, useState } from "react";
import { Modal } from "@/shared/ui";
import { MAX_BLANK_VALUE } from "../model/graph";

/** ▶ 실행 with blanks: fill each `{이름}` (the owner's own words, put into the orders as they are). */
export function RunDialog({
  title,
  blanks,
  onRun,
  onClose,
}: {
  title: string;
  blanks: string[];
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
    <Modal title={`▶ ${title} 실행`} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <p className="text-sm text-ink-soft">지시의 빈칸을 채워 주세요. 쓴 글이 지시에 그대로 들어가요.</p>
        {blanks.map((b, i) => (
          <label key={b} className="flex flex-col gap-1">
            <span className="label">{`{${b}}`}</span>
            <textarea
              className="input min-h-16 text-sm"
              autoFocus={i === 0}
              maxLength={MAX_BLANK_VALUE}
              value={values[b] ?? ""}
              onChange={(e) => setValues({ ...values, [b]: e.target.value })}
            />
          </label>
        ))}
        {error && <p className="text-sm text-[#d14b4b]">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || empty.length > 0}>
            {busy ? "출발하는 중…" : "▶ 실행"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
