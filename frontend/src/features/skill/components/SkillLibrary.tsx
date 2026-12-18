"use client";

import { useState } from "react";
import { Modal } from "@/shared/ui";
import { useSkills } from "../hooks/useSkills";
import { STATUS_LABEL } from "../model/library";
import type { Skill } from "../types";
import { FetchFromUrl } from "./FetchFromUrl";
import { LocalImport } from "./LocalImport";
import { SkillReview } from "./SkillReview";

type Tab = "library" | "local" | "url";

const TABS: { key: Tab; label: string }[] = [
  { key: "library", label: "🧰 보관함" },
  { key: "local", label: "💻 이 컴퓨터에서" },
  { key: "url", label: "🌐 주소로 받기" },
];

/** 🧰 The app's own skill library: bring skills in, review them, and keep them up to date. */
export function SkillLibrary({ onClose }: { onClose: () => void }) {
  const { skills, error, changed, removed } = useSkills();
  const [tab, setTab] = useState<Tab>("library");
  const [selected, setSelected] = useState<number | null>(null);

  const list = skills ?? [];
  const current = list.find((s) => s.id === selected) ?? list.find((s) => s.status === "pending") ?? list[0] ?? null;
  const waiting = list.filter((s) => s.status === "pending" || s.update).length;

  // the result stays on its tab (skipped reasons, the fetched list); this just has the new skills ready
  function added(new_: Skill[]) {
    new_.forEach(changed);
    if (new_.length > 0) setSelected(new_[0].id);
  }

  function show(id: number) {
    setSelected(id);
    setTab("library");
  }

  return (
    <Modal title="🧰 스킬 보관함" onClose={onClose} width={1040}>
      <div className="mb-4 flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            aria-pressed={tab === t.key}
            className={`rounded-full border-2 px-3 py-1 text-sm ${tab === t.key ? "border-brand bg-[#fff1ec]" : "border-line bg-white"}`}
          >
            {t.label}
            {t.key === "library" && waiting > 0 && (
              <span className="ml-1 rounded-full bg-[#ff7a59] px-1.5 text-xs text-white">검토 {waiting}</span>
            )}
          </button>
        ))}
      </div>

      {/* kept mounted, so a fetched list or a result survives a look at the library */}
      <div hidden={tab !== "local"}>
        <LocalImport onAdded={added} onShow={show} />
      </div>
      <div hidden={tab !== "url"}>
        <FetchFromUrl onAdded={added} onShow={show} />
      </div>
      {tab === "library" &&
        (error && !skills ? (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>
        ) : !skills ? (
          <p className="text-sm text-ink-soft">불러오는 중…</p>
        ) : list.length === 0 ? (
          <div className="rounded-2xl bg-[#f6f4fa] p-6 text-center">
            <p className="font-display text-lg">아직 스킬이 없어요 🫙</p>
            <p className="mt-1 text-sm text-ink-soft">
              이 컴퓨터의 스킬을 가져오거나 주소로 받아 보세요. 들여온 스킬은 검토한 뒤 직원에게 붙일 수 있어요.
            </p>
            <div className="mt-3 flex justify-center gap-2">
              <button className="btn btn-ghost" onClick={() => setTab("local")}>💻 이 컴퓨터에서</button>
              <button className="btn btn-ghost" onClick={() => setTab("url")}>🌐 주소로 받기</button>
            </div>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-[280px_1fr]">
            <ul className="max-h-[64vh] space-y-1 overflow-y-auto pr-1">
              {list.map((s) => {
                const st = STATUS_LABEL[s.status];
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => setSelected(s.id)}
                      aria-current={current?.id === s.id}
                      className={`w-full rounded-xl border-2 px-3 py-2 text-left ${current?.id === s.id ? "border-brand bg-[#fff1ec]" : "border-line bg-white hover:bg-[#fffaf2]"}`}
                    >
                      <span className="block truncate font-display">{s.name}</span>
                      <span className="mt-0.5 flex flex-wrap gap-1 text-[11px]">
                        <span className={`rounded-full px-2 ${st.cls}`}>{st.label}</span>
                        {s.update && <span className="rounded-full bg-[#ffe9e0] px-2 text-[#d0603a]">🆕 새 버전</span>}
                        {s.has_scripts && <span className="rounded-full bg-[#fff4d6] px-2 text-[#8a6400]">📜</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="min-w-0">
              {current && <SkillReview
                  key={current.id}
                  skill={current}
                  onChanged={changed}
                  onRemoved={removed}
                  onAct={() => setSelected(current.id)}
                />}
            </div>
          </div>
        ))}
    </Modal>
  );
}
