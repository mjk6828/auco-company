"use client";

import { useState } from "react";
import { Modal } from "@/shared/ui";
import { officeApi } from "../api";
import { THEMES } from "../model/themes";
import { FolderPicker } from "./FolderPicker";

export function CreateOfficeDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const [name, setName] = useState("");
  const [workdir, setWorkdir] = useState("");
  const [themeKey, setThemeKey] = useState("mint");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const office = await officeApi.create({ name, workdir, theme: themeKey });
      onCreated(office.id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="🏢 새 팀 사무실 만들기" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="office-name">팀 이름</label>
          <input id="office-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 프론트엔드팀" required autoFocus />
        </div>
        <div>
          <label className="label" htmlFor="office-dir">작업 폴더 (내 컴퓨터의 절대 경로)</label>
          <div className="flex gap-2">
            <input
              id="office-dir"
              className="input font-mono text-sm"
              value={workdir}
              onChange={(e) => setWorkdir(e.target.value)}
              placeholder="/Users/me/projects/my-app"
              required
            />
            <button type="button" className="btn btn-ghost shrink-0 !px-3 !text-sm" onClick={() => setPicking(true)}>
              📁 고르기
            </button>
          </div>
          <p className="mt-1 text-xs text-ink-soft">이 팀의 직원들은 이 폴더 안에서 일해요. 경로를 붙여넣거나 ‘고르기’로 찾아보세요.</p>
        </div>
        <div>
          <span className="label">바닥 색</span>
          <div className="flex gap-2">
            {Object.entries(THEMES).map(([key, t]) => (
              <button
                type="button"
                key={key}
                onClick={() => setThemeKey(key)}
                className={`flex flex-col items-center gap-1 rounded-xl border-2 px-2 py-1.5 text-xs ${themeKey === key ? "border-brand" : "border-transparent"}`}
              >
                <span className="h-7 w-7 rounded-lg" style={{ background: `repeating-conic-gradient(${t.floorA} 0 25%, ${t.floorB} 0 50%) 0 0/14px 14px`, border: `3px solid ${t.wall}` }} />
                {t.name}
              </button>
            ))}
          </div>
        </div>
        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>취소</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "만드는 중…" : "사무실 열기"}</button>
        </div>
      </form>
      {picking && (
        <FolderPicker
          initialPath={workdir.trim().startsWith("/") ? workdir.trim() : null}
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
