"use client";

import { useEffect, useId } from "react";

// Open modals, innermost last: Escape closes only the top one (a picker opened from a dialog).
const stack: string[] = [];

export function Modal({
  title,
  onClose,
  children,
  width = 460,
  sticky = false,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  width?: number;
  /** Only × (and the dialog's own buttons) close it: no Escape, no click outside (work that took a while to get). */
  sticky?: boolean;
}) {
  const id = useId();

  useEffect(() => {
    stack.push(id);
    return () => {
      stack.splice(stack.indexOf(id), 1);
    };
  }, [id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !sticky && stack[stack.length - 1] === id) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [id, onClose, sticky]);

  return (
    <div
      className="fade-in fixed inset-0 z-[2000] flex items-center justify-center bg-[#3d3a4b]/35 p-4"
      onMouseDown={(e) => !sticky && e.target === e.currentTarget && onClose()}
    >
      <div className="card max-h-[90vh] w-full overflow-y-auto p-6" style={{ maxWidth: width }} role="dialog" aria-label={title}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-display text-xl">{title}</h2>
          <button type="button" className="text-2xl leading-none text-ink-soft hover:text-ink" onClick={onClose} aria-label="닫기">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
