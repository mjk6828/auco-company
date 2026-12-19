"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/shared/ui";
import { officeApi } from "../api";
import { useKits } from "../hooks/useKits";
import { MAX_BRIEF, kitSummary, suggestedFolder } from "../model/kits";
import type { Kit } from "../types";
import { FolderPicker } from "./FolderPicker";

/** 🎁 the example kits as cards; picking one opens its preview (nothing is made before 만들기). */
export function KitGallery() {
  const { kits, error } = useKits();
  const [open, setOpen] = useState<Kit | null>(null);
  const router = useRouter();

  return (
    <>
      {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
      {!kits && !error && <p className="text-sm text-ink-soft">꾸러미 꺼내는 중… 🎁</p>}
      {kits && kits.length === 0 && <p className="text-sm text-ink-soft">들어 있는 꾸러미가 없어요.</p>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {kits?.map((k) => (
          <button
            key={k.id}
            type="button"
            onClick={() => setOpen(k)}
            className="card flex flex-col gap-1 p-4 text-left transition hover:-translate-y-1"
          >
            <span className="text-3xl" aria-hidden>{k.icon}</span>
            <span className="font-display text-lg">{k.name}</span>
            <span className="text-sm text-ink-soft">{k.goal}</span>
            <span className="mt-1 text-xs text-ink-soft">
              {kitSummary(k)}
              {k.own_folder && " · 내 프로젝트 폴더에서"}
            </span>
          </button>
        ))}
      </div>
      {open && (
        <KitPreviewDialog kit={open} onClose={() => setOpen(null)} onMade={(id) => router.push(`/office/${id}`)} />
      )}
    </>
  );
}

/** 🎁 미리 보기: change the name, icon, 일 메모 and folder, see who is hired and which recipes come, then 만들기. */
function KitPreviewDialog({ kit, onClose, onMade }: { kit: Kit; onClose: () => void; onMade: (officeId: number) => void }) {
  const [name, setName] = useState(kit.name);
  const [icon, setIcon] = useState(kit.icon);
  const [brief, setBrief] = useState(kit.brief);
  // null: the new folder the app makes
  const [workdir, setWorkdir] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const folder = workdir ?? suggestedFolder(kit, name);
  const missingFolder = kit.own_folder && !workdir;

  async function make(e: React.FormEvent) {
    e.preventDefault();
    if (busy || missingFolder) return;
    setBusy(true);
    setError(null);
    try {
      const made = await officeApi.installKit(kit.id, {
        name: name.trim(),
        icon: icon.trim(),
        brief: brief === kit.brief ? null : brief,
        workdir,
      });
      onMade(made.office_id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`🎁 ${kit.name} 미리 보기`} onClose={busy ? () => {} : onClose} width={620}>
      <form onSubmit={make} className="space-y-4">
        <p className="text-sm text-ink-soft">
          {kit.goal}. 아래를 고친 뒤 <b>만들기</b>를 누르면 사무실·직원·레시피가 한 번에 생겨요. 그 전에는 아무것도 만들지 않아요.
        </p>
        <div className="flex gap-2">
          <div className="w-20 shrink-0">
            <label className="label" htmlFor="kit-icon">아이콘</label>
            <input
              id="kit-icon"
              className="input text-center text-xl"
              value={icon}
              maxLength={8}
              onChange={(e) => setIcon(e.target.value)}
              aria-describedby="kit-icon-help"
            />
          </div>
          <div className="min-w-0 flex-1">
            <label className="label" htmlFor="kit-name">이름</label>
            <input id="kit-name" className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          </div>
        </div>
        <p id="kit-icon-help" className="-mt-2 text-xs text-ink-soft">아이콘은 이모지 하나예요.</p>

        <div>
          <label className="label" htmlFor="kit-brief">📋 일 메모</label>
          <textarea
            id="kit-brief"
            className="input min-h-24 text-sm"
            value={brief}
            maxLength={MAX_BRIEF}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="예: 반말 금지, 1,500자 안팎"
          />
          <p className="mt-1 text-xs text-ink-soft">이 사무실의 모든 직원이 모든 일에서 늘 지키는 규칙이에요. ({brief.length}/{MAX_BRIEF})</p>
        </div>

        <div>
          <span className="label">📁 폴더</span>
          {kit.own_folder && !workdir ? (
            <p className="rounded-xl bg-[#fff3d6] px-3 py-2 text-sm">일할 프로젝트 폴더를 골라 주세요. 새 폴더는 만들지 않아요.</p>
          ) : (
            <p className="truncate rounded-xl bg-cream px-3 py-2 font-mono text-xs" title={folder ?? ""}>
              {folder}
            </p>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
            {!kit.own_folder && !workdir && <span>없으면 새로 만들어요. 같은 이름이 이미 쓰이면 뒤에 -2가 붙어요.</span>}
            <button type="button" className="btn btn-ghost !px-3 !py-1 !text-xs" onClick={() => setPicking(true)}>
              {kit.own_folder ? "📁 폴더 고르기" : "다른 폴더 쓰기"}
            </button>
            {workdir && !kit.own_folder && (
              <button type="button" className="underline" onClick={() => setWorkdir(null)}>
                새 폴더로 되돌리기
              </button>
            )}
          </div>
        </div>

        <div>
          <span className="label">🙋 채용할 직원 {kit.roles.length}명</span>
          <ul className="space-y-1">
            {kit.roles.map((r) => (
              <li key={r.name} className="flex flex-wrap items-center gap-2 rounded-xl bg-white px-3 py-1.5 text-sm shadow-sm">
                <span aria-hidden>{r.emoji}</span>
                <span className="font-display">{r.name}</span>
                <span className="text-ink-soft">{r.role}</span>
                <span className="ml-auto rounded-full bg-[#eef6ff] px-2 text-xs text-[#2f7fc1]" title="채용한 뒤 ✏️ 정보 수정에서 바꿀 수 있어요">
                  🔑 {r.access_label}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <span className="label">📋 레시피 {kit.recipes.length}개</span>
          <ul className="space-y-1">
            {kit.recipes.map((r) => (
              <li key={r.title} className="rounded-xl bg-white px-3 py-1.5 text-sm shadow-sm">
                <span className="font-display">{r.title}</span>
                <span className="ml-2 text-xs text-ink-soft">{r.steps}단계</span>
                {r.about && <span className="block text-xs text-ink-soft">{r.about}</span>}
              </li>
            ))}
          </ul>
        </div>

        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>취소</button>
          <button className="btn btn-primary" disabled={busy || missingFolder} title={missingFolder ? "폴더를 먼저 골라 주세요" : undefined}>
            {busy ? "만드는 중…" : "🎁 만들기"}
          </button>
        </div>
      </form>
      {picking && (
        <FolderPicker
          initialPath={workdir}
          onClose={() => setPicking(false)}
          onPick={(p) => {
            setWorkdir(p);
            setPicking(false);
          }}
        />
      )}
    </Modal>
  );
}
