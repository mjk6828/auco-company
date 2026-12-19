"use client";

import { useEffect, useState } from "react";
import { issuesApi } from "../api";
import { MAX_IMPORT, githubHref, togglePick } from "../model/github";
import type { GitHubImport as ImportResult, GitHubItem, GitHubStatus, Issue } from "../types";

/** 🐙 GitHub에서 가져오기: pick open issues of the office folder's GitHub repository; they become board issues.
 * Read only. GitHub text is written by anyone: drawn as text only. Nothing starts working on import. */
export function GitHubImport({
  officeId,
  onImported,
  onClose,
}: {
  officeId: number;
  onImported: (issues: Issue[]) => void;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<GitHubStatus | null>(null);
  const [items, setItems] = useState<GitHubItem[] | null>(null);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  async function search(words: string) {
    setBusy(true);
    setError(null);
    try {
      setItems(await issuesApi.githubIssues(officeId, words));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let alive = true;
    issuesApi
      .githubStatus(officeId)
      .then(async (s) => {
        if (!alive) return;
        setStatus(s);
        if (s.ok) {
          const list = await issuesApi.githubIssues(officeId, "");
          if (alive) setItems(list);
        }
      })
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [officeId]);

  async function bring() {
    setBusy(true);
    setError(null);
    try {
      const r = await issuesApi.githubImport(officeId, picked);
      setResult(r);
      setPicked([]);
      if (r.created.length) onImported(r.created);
      setItems(await issuesApi.githubIssues(officeId, q));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2 rounded-2xl border-2 border-line bg-white p-3" aria-label="GitHub에서 가져오기">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 font-display text-base">🐙 GitHub에서 가져오기</h3>
        <button className="btn btn-ghost !px-3 !py-1 text-sm" onClick={onClose}>닫기</button>
      </div>

      {!status && !error && <p className="text-sm text-ink-soft">GitHub 저장소를 확인하고 있어요…</p>}
      {status && (
        <p className="text-xs text-ink-soft">
          저장소 <span className="font-bold text-ink">{status.repo ?? "없음"}</span> · 열린 이슈를 골라 보드에 올려요. 가져와도
          바로 일하지 않고, 📋 이슈 처리를 눌러야 회의가 열려요.
        </p>
      )}
      {status && !status.ok && <p className="rounded-xl bg-[#fff1e6] p-2 text-sm text-[#a5531c]">{status.reason}</p>}

      {status?.ok && (
        <>
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void search(q);
            }}
          >
            <input
              className="input !py-1 text-sm"
              value={q}
              maxLength={100}
              onChange={(e) => setQ(e.target.value)}
              placeholder="검색 (예: 로그인 label:bug)"
              aria-label="GitHub 이슈 검색"
            />
            <button className="btn btn-ghost !px-3 !py-1 text-sm" disabled={busy}>🔍</button>
          </form>

          {items && items.length === 0 && <p className="text-sm text-ink-soft">열린 이슈가 없어요.</p>}
          {items && items.length > 0 && (
            <ul className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
              {items.map((i) => (
                <GitHubRow
                  key={i.number}
                  item={i}
                  picked={picked.includes(i.number)}
                  full={picked.length >= MAX_IMPORT}
                  onToggle={() => setPicked((p) => togglePick(p, i.number))}
                />
              ))}
            </ul>
          )}

          <div className="flex items-center justify-end gap-2">
            <span className="text-xs text-ink-soft">
              {picked.length}개 골랐어요 (한 번에 {MAX_IMPORT}개까지)
            </span>
            <button className="btn btn-primary !py-1 text-sm" disabled={busy || picked.length === 0} onClick={bring}>
              가져오기
            </button>
          </div>
        </>
      )}

      {result && (
        <div className="rounded-xl bg-[#f3faf5] p-2 text-xs" role="status">
          {result.created.length > 0 && <p>✅ {result.created.length}개를 보드에 올렸어요.</p>}
          {result.skipped.map((s) => (
            <p key={s.number} className="text-ink-soft">
              #{s.number}: {s.reason}
            </p>
          ))}
        </div>
      )}
      {error && <p className="text-sm text-red-500">{error}</p>}
    </section>
  );
}

function GitHubRow({
  item,
  picked,
  full,
  onToggle,
}: {
  item: GitHubItem;
  picked: boolean;
  full: boolean;
  onToggle: () => void;
}) {
  const done = item.imported_issue_id !== null;
  const href = githubHref(item.url);
  return (
    <li className={`rounded-xl border-2 p-2 text-sm ${picked ? "border-brand bg-[#fff1ec]" : "border-line"}`}>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-1"
          checked={picked}
          disabled={done || (full && !picked)}
          onChange={onToggle}
          aria-label={`#${item.number} 고르기`}
        />
        <span className="min-w-0 flex-1">
          <span className="font-bold">#{item.number}</span> <span className="break-words">{item.title}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-ink-soft">
            {done && <span className="rounded-full bg-[#e7f6ec] px-1.5 text-[#2f7a4b]">가져옴</span>}
            {item.labels.map((l) => (
              <span key={l} className="rounded-full bg-[#f1eefa] px-1.5">
                {l}
              </span>
            ))}
            {item.author && <span>@{item.author}</span>}
            {item.updated_at && <span>{item.updated_at.slice(0, 10)}</span>}
            {href && (
              <a className="underline" href={href} target="_blank" rel="noopener noreferrer">
                GitHub에서 보기
              </a>
            )}
          </span>
        </span>
      </label>
      {item.body && (
        <details className="mt-1 pl-6 text-xs text-ink-soft">
          <summary className="cursor-pointer">본문 보기</summary>
          <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap break-words">{item.body}</p>
        </details>
      )}
    </li>
  );
}
