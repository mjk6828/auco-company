"use client";

import { useEffect, useState } from "react";
import { skillApi } from "../api";
import type { ImportResult, LocalSkill, Skill } from "../types";

/** Pick skills from this computer's ~/.claude to copy into the library (they wait for review there). */
export function LocalImport({ onAdded, onShow }: { onAdded: (added: Skill[]) => void; onShow: (id: number) => void }) {
  const [list, setList] = useState<LocalSkill[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  useEffect(() => {
    let stale = false;
    skillApi.local().then(
      (l) => !stale && setList(l),
      (err: Error) => !stale && setError(err.message),
    );
    return () => {
      stale = true;
    };
  }, []);

  const q = filter.trim().toLowerCase();
  const shown = (list ?? []).filter(
    (s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q) || s.origin.toLowerCase().includes(q),
  );

  function toggle(key: string) {
    setPicked((p) => {
      const next = new Set(p);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function bring() {
    setBusy(true);
    setError(null);
    try {
      const r = await skillApi.importLocal([...picked]);
      const skipped = new Set(r.skipped.map((k) => k.key));
      setList((l) => l?.map((s) => (picked.has(s.key) && !skipped.has(s.key) ? { ...s, imported: true } : s)) ?? l);
      setResult(r);
      setPicked(new Set());
      onAdded(r.added);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (error && !list) return <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>;
  if (!list) return <p className="text-sm text-ink-soft">이 컴퓨터의 스킬을 찾는 중…</p>;
  if (list.length === 0)
    return <p className="text-sm text-ink-soft">~/.claude에서 스킬을 찾지 못했어요. 주소로 받기를 써 보세요.</p>;

  return (
    <div className="space-y-3">
      <p className="text-xs text-ink-soft">
        ~/.claude/skills 와 설치된 플러그인의 스킬이에요. 고르면 앱 보관함으로 <b>복사</b>해 와요(원본은 그대로). 복사한 스킬은 검토한 뒤에 쓸 수 있어요.
      </p>
      <input className="input" aria-label="스킬 찾기" placeholder="🔍 이름·설명으로 찾기" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <ul className="max-h-[46vh] space-y-1 overflow-y-auto pr-1">
        {shown.map((s) => (
          <li key={s.key}>
            <label
              className={`flex cursor-pointer gap-2 rounded-xl border-2 px-3 py-2 ${picked.has(s.key) ? "border-brand bg-[#fff1ec]" : "border-line bg-white"} ${s.imported ? "opacity-50" : ""}`}
            >
              <input type="checkbox" checked={picked.has(s.key)} disabled={s.imported} onChange={() => toggle(s.key)} className="mt-1" />
              <span className="min-w-0 flex-1">
                <span className="font-display">{s.name}</span>
                <span className="ml-2 text-xs text-ink-soft">{s.imported ? "보관함에 있어요" : s.origin}</span>
                {s.description && <span className="block truncate text-xs text-ink-soft" title={s.description}>{s.description}</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {result && (
        <div className="rounded-xl bg-[#f6f4fa] px-3 py-2 text-sm">
          {result.added.length > 0 && <p>📥 {result.added.length}개를 들여왔어요. 검토한 뒤에 쓸 수 있어요.{" "}
              <button type="button" className="underline" onClick={() => onShow(result.added[0].id)}>🧰 보관함에서 검토하기</button>
            </p>}
          {result.skipped.map((k) => (
            <p key={k.key} className="text-xs text-[#b33c3c]">
              {k.key}: {k.reason}
            </p>
          ))}
        </div>
      )}
      {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
      <div className="flex justify-end">
        <button className="btn btn-primary" disabled={busy || picked.size === 0} onClick={bring}>
          {busy ? "가져오는 중…" : `📥 ${picked.size}개 가져오기`}
        </button>
      </div>
    </div>
  );
}
