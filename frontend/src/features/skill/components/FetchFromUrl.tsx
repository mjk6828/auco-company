"use client";

import { useState } from "react";
import { skillApi } from "../api";
import { shortHash, splitStripped } from "../model/library";
import type { FetchResult, ImportResult, Skill } from "../types";

/** Download a GitHub repository (or folder) or a .zip once, then pick which skill folders go to the library. */
export function FetchFromUrl({ onAdded, onShow }: { onAdded: (added: Skill[]) => void; onShow: (id: number) => void }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<"fetch" | "add" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<FetchResult | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const [result, setResult] = useState<ImportResult | null>(null);

  async function fetchIt(e: React.FormEvent) {
    e.preventDefault();
    setBusy("fetch");
    setError(null);
    setResult(null);
    try {
      const r = await skillApi.fetch(url.trim());
      setFound(r);
      const ready = r.candidates.filter((c) => !c.error && !c.imported);
      setPicked(new Set(ready.length === 1 ? [ready[0].path] : []));
    } catch (err) {
      setError((err as Error).message);
      setFound(null);
    } finally {
      setBusy(null);
    }
  }

  async function add() {
    if (!found) return;
    setBusy("add");
    setError(null);
    try {
      const r = await skillApi.addFetched(found.token, [...picked]);
      setResult(r);
      const skipped = new Set(r.skipped.map((k) => k.key));
      setFound({
        ...found,
        candidates: found.candidates.map((c) => (picked.has(c.path) && !skipped.has(c.path) ? { ...c, imported: true } : c)),
      });
      setPicked(new Set());
      onAdded(r.added);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function toggle(path: string) {
    setPicked((p) => {
      const next = new Set(p);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  return (
    <div className="space-y-3">
      <form onSubmit={fetchIt} className="flex gap-2">
        <input
          className="input flex-1 font-mono text-sm"
          aria-label="스킬 주소"
          placeholder="https://github.com/<계정>/<저장소>  또는  https://…/skills.zip"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          maxLength={500}
          required
        />
        <button className="btn btn-primary shrink-0" disabled={!!busy || !url.trim()}>
          {busy === "fetch" ? "받는 중…" : "🌐 받기"}
        </button>
      </form>
      <p className="text-xs text-ink-soft">
        공개 GitHub 저장소(또는 <span className="font-mono">/tree/&lt;브랜치&gt;/&lt;폴더&gt;</span>)나 https .zip 주소를 받아요. GitHub는 지금
        커밋에 고정해서 받고, 받은 스킬은 검토하기 전에는 쓸 수 없어요.
      </p>
      {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}

      {found && (
        <div className="space-y-2">
          <p className="break-all text-xs text-ink-soft">
            📦 <span className="font-mono">{found.source}</span> · <span className="font-mono">{shortHash(found.ref)}</span> · 스킬{" "}
            {found.candidates.length}개
          </p>
          <ul className="max-h-[40vh] space-y-1 overflow-y-auto pr-1">
            {found.candidates.map((c) => {
              const { risky } = splitStripped(c.stripped_keys);
              const off = !!c.error || c.imported;
              return (
                <li key={c.path}>
                  <label
                    className={`flex gap-2 rounded-xl border-2 px-3 py-2 ${picked.has(c.path) ? "border-brand bg-[#fff1ec]" : "border-line bg-white"} ${off ? "opacity-60" : "cursor-pointer"}`}
                  >
                    <input type="checkbox" className="mt-1" checked={picked.has(c.path)} disabled={off} onChange={() => toggle(c.path)} />
                    <span className="min-w-0 flex-1">
                      <span className="font-display">{c.name || c.path || "(맨 위 폴더)"}</span>
                      <span className="ml-2 font-mono text-xs text-ink-soft">{c.path || "/"}</span>
                      <span className="ml-2 text-xs text-ink-soft">파일 {c.files}개</span>
                      {c.description && <span className="block truncate text-xs text-ink-soft" title={c.description}>{c.description}</span>}
                      <span className="mt-0.5 flex flex-wrap gap-1 text-[11px]">
                        {c.imported && <span className="rounded-full bg-[#e5f7ec] px-2 text-[#2f9461]">보관함에 있어요</span>}
                        {c.has_scripts && <span className="rounded-full bg-[#fff4d6] px-2 text-[#8a6400]">📜 스크립트</span>}
                        {risky.map((r) => (
                          <span key={r.key} className="rounded-full bg-[#ffeaea] px-2 text-[#b33c3c]" title={r.why}>⚠️ {r.key}</span>
                        ))}
                        {c.error && <span className="text-[#b33c3c]">{c.error}</span>}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="flex justify-end">
            <button className="btn btn-primary" disabled={!!busy || picked.size === 0} onClick={add}>
              {busy === "add" ? "넣는 중…" : `📥 ${picked.size}개 보관함에 넣기`}
            </button>
          </div>
        </div>
      )}
      {result && (
        <div className="rounded-xl bg-[#f6f4fa] px-3 py-2 text-sm">
          {result.added.length > 0 && <p>📥 {result.added.length}개를 넣었어요. 검토한 뒤에 쓸 수 있어요.{" "}
              <button type="button" className="underline" onClick={() => onShow(result.added[0].id)}>🧰 보관함에서 검토하기</button>
            </p>}
          {result.skipped.map((k) => (
            <p key={k.key} className="text-xs text-[#b33c3c]">
              {k.key || "(맨 위 폴더)"}: {k.reason}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
