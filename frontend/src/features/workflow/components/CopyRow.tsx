import type { ReactNode } from "react";

/** One 칸: its name, how it starts, its length and 복사. */
export function CopyRow({
  name,
  preview,
  count,
  over = false,
  copied,
  hint,
  children,
  onCopy,
}: {
  name: string;
  preview: string;
  count: string;
  over?: boolean;
  copied: boolean;
  hint?: string;
  /** More of the row, before 복사. */
  children?: ReactNode;
  onCopy: () => void;
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg bg-white px-2 py-1 text-sm">
      <span className="w-20 shrink-0 font-display">{name}</span>
      <span className="min-w-0 flex-1 truncate text-ink-soft" title={preview}>
        {preview.split("\n")[0]}
      </span>
      <span className={`shrink-0 text-xs ${over ? "font-display text-[#d14b4b]" : "text-ink-soft"}`}>
        {over && "⚠️ "}
        {count}
      </span>
      {children}
      <button
        type="button"
        className="btn btn-ghost shrink-0 !px-2 !py-0.5 text-xs"
        title={hint ?? `${name} 복사`}
        aria-label={copied ? `${name} 복사했어요` : `${name} 복사`}
        onClick={onCopy}
      >
        {copied ? "✓ 복사했어요" : "복사"}
      </button>
    </div>
  );
}
