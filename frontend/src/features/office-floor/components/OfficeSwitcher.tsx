"use client";

import Link from "next/link";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { type Office, officeApi } from "@/features/office";
import { type OfficeGroup, groupOffices } from "../model/switcher";

/** The office name in the header: opens a list of every office and moves to the one picked. */
export function OfficeSwitcher({ office, accent }: { office: Office; accent: string }) {
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState<OfficeGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const load = () => {
    Promise.all([officeApi.list(), officeApi.divisions()]).then(
      ([offices, divisions]) => {
        setGroups(groupOffices(offices, divisions));
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  };

  const toggle = () => {
    if (!open) load(); // read fresh each time: offices and headcounts change
    setOpen(!open);
  };

  const close = (focusButton: boolean) => {
    setOpen(false);
    if (focusButton) button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close(true);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
    if (items.length === 0) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? (at + 1) % items.length : (at <= 0 ? items.length : at) - 1;
    items[next].focus();
  };

  return (
    <div ref={box} className="relative" onKeyDown={onKey}>
      <button
        ref={button}
        type="button"
        className="flex items-center gap-1.5 rounded-xl px-1 -mx-1 hover:bg-white/60"
        aria-haspopup="menu"
        aria-expanded={open}
        title="다른 사무실로 가기"
        onClick={toggle}
      >
        <h1 className="font-display text-2xl" style={{ color: accent }}>{office.name}</h1>
        <span className="text-sm text-ink-soft" aria-hidden>{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label="사무실 고르기"
          className="absolute left-0 top-full z-40 mt-1 max-h-[60vh] w-72 overflow-y-auto rounded-2xl border-2 border-[#efe3cf] bg-white p-2 shadow-lg"
        >
          {error && <p className="px-2 py-1 text-xs text-[#d14b4b]">{error}</p>}
          {!groups && !error && <p className="px-2 py-1 text-xs text-ink-soft">사무실 불러오는 중…</p>}
          {groups?.map((g) => (
            <div key={g.division?.id ?? "none"} className="py-1">
              <p className="px-2 pb-0.5 text-[11px] text-ink-soft">
                {g.division ? `${g.division.emoji} ${g.division.name}` : groups.length > 1 ? "본부 없는 팀" : "팀 사무실"}
              </p>
              {g.offices.map((o) => {
                const here = o.id === office.id;
                return (
                  <Link
                    key={o.id}
                    href={`/office/${o.id}`}
                    role="menuitem"
                    aria-current={here ? "page" : undefined}
                    className={`flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm hover:bg-[#fff5e8] focus:bg-[#fff5e8] focus:outline-none ${here ? "font-display" : ""}`}
                    onClick={() => setOpen(false)}
                  >
                    <span className="min-w-0 flex-1 truncate">{o.name}</span>
                    {o.working > 0 && <span className="text-xs text-ink-soft">⌨️ {o.working}</span>}
                    <span className="text-xs text-ink-soft">👥 {o.headcount}</span>
                    {here && <span className="text-xs" aria-label="지금 사무실">📍</span>}
                  </Link>
                );
              })}
            </div>
          ))}
          <Link
            href="/"
            role="menuitem"
            className="mt-1 block rounded-xl border-t border-[#efe3cf] px-2 py-1.5 text-xs text-ink-soft hover:bg-[#fff5e8] focus:bg-[#fff5e8] focus:outline-none"
            onClick={() => setOpen(false)}
          >
            🏠 로비로
          </Link>
        </div>
      )}
    </div>
  );
}
