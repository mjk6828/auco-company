"use client";

import { useState } from "react";
import { Modal } from "@/shared/ui";
import { useFolderListing } from "../hooks/useFolderListing";

/** "/Users/me/app" → [["/", "/"], ["Users", "/Users"], ["me", "/Users/me"], ["app", "/Users/me/app"]] */
function crumbs(path: string): [string, string][] {
  if (!path.startsWith("/")) return [[path, path]];
  const parts = path.split("/").filter(Boolean);
  return [["/", "/"], ...parts.map((p, i): [string, string] => [p, "/" + parts.slice(0, i + 1).join("/")])];
}

export function FolderPicker({
  initialPath,
  onPick,
  onClose,
}: {
  initialPath: string | null;
  onPick: (path: string) => void;
  onClose: () => void;
}) {
  const [path, setPath] = useState<string | null>(initialPath);
  const [hidden, setHidden] = useState(false);
  const [filter, setFilter] = useState("");
  const { listing, error, loading } = useFolderListing(path, hidden);

  function go(next: string | null) {
    setFilter("");
    setPath(next);
  }

  const shown = (listing?.folders ?? []).filter((f) => f.toLowerCase().includes(filter.trim().toLowerCase()));
  const childPath = (name: string) => (listing!.path === "/" ? `/${name}` : `${listing!.path}/${name}`);

  return (
    <Modal title="📁 작업 폴더 고르기" onClose={onClose} width={580}>
      {/* where we are */}
      <div className="mb-3 flex flex-wrap items-center gap-1 rounded-xl bg-cream px-2 py-1.5 font-mono text-xs">
        {listing ? (
          crumbs(listing.path).map(([label, full], i, all) => (
            <span key={full} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => go(full)}
                className={`rounded-md px-1.5 py-0.5 hover:bg-white ${i === all.length - 1 ? "font-bold text-brand-dark" : "text-ink-soft"}`}
              >
                {label}
              </button>
              {i > 0 && i < all.length - 1 && <span className="text-ink-soft">/</span>}
            </span>
          ))
        ) : (
          <span className="px-1.5 py-0.5 text-ink-soft">{path ?? "홈 폴더"}</span>
        )}
      </div>

      {/* tools */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-ghost !px-3 !py-1 !text-sm" onClick={() => go(null)}>🏠 홈</button>
        <button
          type="button"
          className="btn btn-ghost !px-3 !py-1 !text-sm"
          onClick={() => listing?.parent && go(listing.parent)}
          disabled={!listing?.parent}
        >
          ⬆ 위로
        </button>
        <input
          className="input !w-auto flex-1 !py-1 text-sm"
          placeholder="이 안에서 찾기"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="폴더 이름으로 찾기"
        />
        <label className="flex items-center gap-1 text-xs text-ink-soft">
          <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
          숨김 폴더
        </label>
      </div>

      {error && <p className="mb-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}

      {/* folders */}
      <div className={`h-72 overflow-y-auto rounded-2xl border-2 border-line bg-white p-1.5 transition ${loading ? "opacity-60" : ""}`}>
        {listing && shown.length === 0 && (
          <p className="p-6 text-center text-sm text-ink-soft">
            {filter ? "찾는 이름의 폴더가 없어요." : "하위 폴더가 없어요. 이 폴더를 그대로 고를 수 있어요."}
          </p>
        )}
        {listing &&
          shown.map((name) => (
            <button
              type="button"
              key={name}
              onClick={() => go(childPath(name))}
              className="flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-left text-sm hover:bg-[#fff1ec]"
            >
              <span>📁</span>
              <span className="truncate">{name}</span>
              <span className="ml-auto text-ink-soft">›</span>
            </button>
          ))}
        {listing?.truncated && <p className="p-2 text-center text-xs text-ink-soft">폴더가 많아서 앞의 500개만 보여요. 위의 찾기를 써 보세요.</p>}
      </div>

      <div className="mt-4 flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate font-mono text-xs text-ink-soft" title={listing?.path}>
          {listing ? `선택: ${listing.path}` : ""}
        </p>
        <button type="button" className="btn btn-ghost" onClick={onClose}>취소</button>
        <button type="button" className="btn btn-primary" disabled={!listing || loading} onClick={() => listing && onPick(listing.path)}>
          이 폴더로 정하기
        </button>
      </div>
    </Modal>
  );
}
