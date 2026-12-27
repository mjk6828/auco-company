"use client";

import { useRef, useState } from "react";
import type { Employee } from "@/features/staff";
import { Modal } from "@/shared/ui";
import { useGrantKinds } from "../hooks/useGrantKinds";
import { whenOf } from "../model/branch";
import { RESULT_FORMATS } from "../model/exportResult";
import { grantLabel } from "../model/grants";
import { MAX_FILE_BYTES, type RecipeFile, draftFromFile, guessStaff, offered, readRecipeFile } from "../model/recipeFile";
import { orderOf } from "../model/steps";
import type { WorkflowDraft } from "../types";

/** 📦 ⬆️ a recipe from a file: read it, pick who does each step and which 🔑 grants to turn on (all off at first), then
 * open it unsaved in the editor. The file may be someone else's: its words are shown as text only. */
export function RecipeImportDialog({ employees, onOpen, onClose }: { employees: Employee[]; onOpen: (d: WorkflowDraft) => void; onClose: () => void }) {
  const [file, setFile] = useState<RecipeFile | null>(null);
  const [picked, setPicked] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [staff, setStaff] = useState<Record<string, number | null>>({});
  const [on, setOn] = useState<Record<string, string[]>>({});
  const { kinds, error: kindsError } = useGrantKinds();
  const picking = useRef(0); // the newest file picked: a slower older one never replaces it

  async function pick(f: File | undefined) {
    if (!f) return;
    const turn = ++picking.current;
    setFile(null);
    setPicked(f.name);
    setError(null);
    try {
      if (f.size > MAX_FILE_BYTES) throw new Error("파일이 너무 커요. 이 앱에서 내보낸 레시피 파일인지 확인해 주세요.");
      const text = await f.text().catch(() => {
        throw new Error("파일을 읽지 못했어요. 다시 골라 주세요.");
      });
      const read = readRecipeFile(text);
      if (turn !== picking.current) return;
      setFile(read);
      setStaff(guessStaff(read, employees));
      setOn({});
    } catch (err) {
      if (turn === picking.current) setError((err as Error).message);
    }
  }

  function assign(step: string, id: number | null) {
    setStaff((s) => ({ ...s, [step]: id }));
    setOn((g) => ({ ...g, [step]: [] })); // 허락 never passes to someone else
  }

  const toggle = (step: string, grant: string) =>
    setOn((g) => {
      const now = g[step] ?? [];
      return { ...g, [step]: now.includes(grant) ? now.filter((x) => x !== grant) : [...now, grant] };
    });

  const steps = file ? orderOf(file.steps, file.arrows).map((id) => file.steps.find((s) => s.id === id)!) : [];
  const numberOf = (id: string) => steps.findIndex((s) => s.id === id) + 1;
  // what can be turned on now: only on steps with someone on them
  const open = steps.filter((s) => staff[s.id] != null).map((s) => ({ id: s.id, grants: offered(s, kinds) }));
  const total = open.reduce((n, s) => n + s.grants.length, 0);
  const count = open.reduce((n, s) => n + s.grants.filter((g) => on[s.id]?.includes(g)).length, 0);
  const unknown = file ? file.dropped + (kinds.length ? steps.reduce((n, s) => n + s.grants.length - offered(s, kinds).length, 0) : 0) : 0;
  const alone = steps.filter((s) => staff[s.id] == null).length;

  return (
    <Modal title="📦 파일로 레시피 가져오기" onClose={onClose} width={file ? 680 : 460} sticky={file !== null}>
      <div className="flex flex-col gap-3 text-sm">
        <p>내보낸 레시피 파일(.auco.json)을 골라 주세요.</p>
        <label className="flex flex-wrap items-center gap-2 rounded-2xl focus-within:ring-2 focus-within:ring-brand">
          <span className="btn btn-ghost cursor-pointer">📂 {picked ? "다른 파일 고르기" : "파일 고르기"}</span>
          {picked && <span className="min-w-0 break-all text-xs text-ink-soft">{picked}</span>}
          <input
            type="file"
            accept=".json,application/json"
            className="sr-only"
            onChange={(e) => {
              void pick(e.target.files?.[0]);
              e.target.value = ""; // the same file can be picked again after it changed
            }}
          />
        </label>
        {error && (
          <p className="text-[#d14b4b]" role="alert">
            {error}
          </p>
        )}
        {!file && !error && <p className="text-xs text-ink-soft">고르면 먼저 내용을 보여 드려요. 저장하기 전에는 아무것도 생기지 않아요.</p>}
        {file && (
          <>
            <div className="rounded-2xl bg-cream px-3 py-2">
              <p className="break-words font-display text-lg">📋 {file.title || "(이름 없음)"}</p>
              {file.about && <p className="break-words text-ink-soft">{file.about}</p>}
              <p className="mt-1 text-xs text-ink-soft">
                {steps.length}단계 · {RESULT_FORMATS.find((f) => f.key === file.result_format)?.label}
                {file.deliverable && ` · 결과물은 ${numberOf(file.deliverable)}번째 단계`}
              </p>
              {Object.entries(file.fields).map(([k, g]) => (
                <p key={k} className="break-words text-xs text-ink-soft">
                  채울 칸 {`{${k}}`}
                  {g.long && " 📄 긴 칸"}
                  {g.hint && ` · ${g.hint}`}
                  {g.example && ` · 예: ${g.example}`}
                </p>
              ))}
            </div>
            <p className="rounded-2xl bg-[#fff3d6] px-3 py-2 text-xs">
              지시는 직원이 그대로 따르는 글이에요. 남이 만든 파일이면 단계마다 펼쳐서 읽어 보세요.
            </p>
            {total > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-2xl border-2 border-[#f5d48a] px-3 py-2 text-xs">
                <p className="min-w-0 flex-1">
                  🔑 묻지 않는 일 {total}개가 들어 있어요. 지금은 {count === 0 ? "모두 꺼 뒀어요" : `${count}개를 켰어요`}. 켜지 않은 일은 직원이 그때 물어봐요.
                </p>
                <button
                  type="button"
                  className="btn btn-ghost !px-2 !py-0.5 text-xs"
                  onClick={() => setOn(count === total ? {} : Object.fromEntries(open.map((s) => [s.id, s.grants])))}
                >
                  {count === total ? "모두 끄기" : "모두 켜기"}
                </button>
              </div>
            )}
            {unknown > 0 && <p className="text-xs text-ink-soft">이 앱에서 쓸 수 없는 허락 {unknown}개는 뺐어요.</p>}
            {kindsError && <p className="text-xs text-[#c24a4a]">앱이 정한 허락 묶음을 불러오지 못했어요: {kindsError}</p>}
            <ol className="flex flex-col gap-2">
              {steps.map((s, i) => {
                const grants = offered(s, kinds);
                const from = [s.who.name, s.who.role].filter(Boolean).join(" · ");
                return (
                  <li key={s.id} className="flex flex-col gap-1.5 rounded-2xl border-2 border-line bg-white p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display">{i + 1}번째 단계</span>
                      <select
                        className="input !w-auto min-w-0 !py-1 text-sm"
                        aria-label={`${i + 1}번째 단계 담당`}
                        value={staff[s.id] ?? ""}
                        onChange={(e) => assign(s.id, e.target.value ? Number(e.target.value) : null)}
                      >
                        <option value="">담당을 골라 주세요</option>
                        {employees.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.name} · {e.role}
                          </option>
                        ))}
                      </select>
                      {from && <span className="min-w-0 break-words text-xs text-ink-soft">파일에서는 {from}</span>}
                    </div>
                    <details>
                      <summary className="cursor-pointer break-words text-ink-soft">
                        {s.choose ? "🙋 " : s.confirm ? "✋ " : ""}
                        {s.prompt.split("\n")[0].slice(0, 60) || "(할 일 없음)"}
                      </summary>
                      <p className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-cream px-3 py-2 text-xs">{s.prompt}</p>
                    </details>
                    {file.arrows
                      .filter((a) => a.source === s.id && (a.when || a.otherwise || a.again))
                      .map((a) => (
                        <p key={a.target} className="break-words text-xs text-ink-soft">
                          {a.again ? "↩" : "🔀"} {a.otherwise ? "그 밖에" : whenOf(a) || "(조건 없음)"} → {numberOf(a.target)}번째 단계
                        </p>
                      ))}
                    {grants.length > 0 && (
                      <fieldset disabled={staff[s.id] == null} className="flex flex-col gap-0.5 text-xs disabled:opacity-50">
                        <legend className="text-ink-soft">🔑 묻지 않고 하게 할 일{staff[s.id] == null && " (담당을 먼저 골라 주세요)"}</legend>
                        {grants.map((g) => (
                          <label key={g} className="flex items-start gap-1.5">
                            <input type="checkbox" checked={on[s.id]?.includes(g) ?? false} onChange={() => toggle(s.id, g)} />
                            <span className="min-w-0 break-all">{grantLabel(g, kinds)}</span>
                          </label>
                        ))}
                      </fieldset>
                    )}
                  </li>
                );
              })}
            </ol>
            {alone > 0 && <p className="text-xs text-ink-soft">담당이 없는 단계가 {alone}개 있어요. 저장은 되지만, 돌리려면 담당을 골라야 해요.</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                그만두기
              </button>
              <button type="button" className="btn btn-primary" onClick={() => onOpen(draftFromFile(file, staff, on))}>
                새 레시피로 열기
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
