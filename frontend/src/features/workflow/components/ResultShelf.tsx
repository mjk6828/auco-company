"use client";

import { useResults } from "../hooks/useResults";
import { ratingEmoji, RATINGS } from "../model/recipe";
import { MAX_QUERY, madeLabel } from "../model/shelf";

/** 🎁 결과물 보관함: every finished result by the title read from it (agent output: text only). Opening one shows its
 * run, with the 결과물 card. */
export function ResultShelf({
  officeId,
  query,
  onQuery,
  onOpen,
}: {
  officeId: number;
  query: string;
  onQuery: (q: string) => void;
  onOpen: (runId: number) => void;
}) {
  const { items, hasMore, loading, adding, error, more, retry } = useResults(officeId, query);
  const asked = query.trim() !== "";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-display text-xl">🎁 결과물 보관함</h2>
        <input
          type="search"
          className="input min-w-0 flex-1 basis-56"
          value={query}
          maxLength={MAX_QUERY}
          onChange={(e) => onQuery(e.target.value)}
          placeholder="제목이나 레시피 이름으로 찾기"
          aria-label="결과물 찾기"
        />
      </div>
      {error && (
        <p className="text-sm text-[#d14b4b]" role="alert">
          {error}{" "}
          <button type="button" className="underline" onClick={retry}>
            다시 불러오기
          </button>
        </p>
      )}
      <ul className={`flex min-h-0 flex-col gap-2 overflow-y-auto pb-2 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
        {items.map((r) => (
          <li key={r.run_id}>
            <button
              type="button"
              className="card flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#fff4ea]"
              onClick={() => onOpen(r.run_id)}
            >
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 break-words font-display">{r.title}</span>
                <span className="mt-0.5 block truncate text-xs text-ink-soft">
                  {madeLabel(r.created_at)} · 📋 {r.recipe}
                  {r.scheduled && " · ⏰ 예약"}
                </span>
              </span>
              {r.rating && (
                <span className="text-lg" role="img" aria-label={RATINGS.find((x) => x.key === r.rating)?.label}>
                  {ratingEmoji(r.rating)}
                </span>
              )}
            </button>
          </li>
        ))}
        {hasMore && !loading && (
          <li className="text-center">
            <button type="button" className="btn btn-ghost" disabled={adding} onClick={more}>
              {adding ? "불러오는 중…" : "더 보기"}
            </button>
          </li>
        )}
      </ul>
      {items.length === 0 && !error && (
        <p className="text-sm text-ink-soft" role="status">
          {loading
            ? "불러오는 중…"
            : asked
              ? "찾는 결과물이 없어요. 다른 낱말로 찾아 보세요."
              : "아직 결과물이 없어요. 레시피를 끝까지 돌리면 여기에 모여요."}
        </p>
      )}
    </div>
  );
}
