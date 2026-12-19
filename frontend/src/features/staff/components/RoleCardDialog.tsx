"use client";

import { useEffect, useRef, useState } from "react";
import { SkillPicker } from "@/features/skill";
import { Modal } from "@/shared/ui";
import { roleApi } from "../api";
import { useRoleDraft } from "../hooks/useRoleDraft";
import {
  DEFAULT_EMOJI,
  MAX_ABOUT,
  MAX_ROLE_NAME,
  MAX_ROLE_TEXT,
  applyDraft,
  draftOverwrites,
  emojiProblem,
  roleNameProblem,
} from "../model/roles";
import type { RoleCard, RoleCardInput } from "../types";

const EMOJIS = [DEFAULT_EMOJI, "📣", "📊", "🛠️", "🧪", "💬", "📦", "🧭", "🎯", "🧾", "🌐", "🤝"];

/** 📇 Make a role card (`card` null) or edit one. Employees already hired from it keep what they copied. */
export function RoleCardDialog({
  roles,
  card,
  initial,
  onClose,
  onSaved,
  onRemoved,
}: {
  roles: readonly RoleCard[];
  card: RoleCard | null;
  initial: RoleCardInput;
  onClose: () => void;
  onSaved: (role: RoleCard) => void;
  onRemoved: (id: number) => void;
}) {
  const [form, setForm] = useState<RoleCardInput>(initial);
  const [about, setAbout] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [askOverwrite, setAskOverwrite] = useState(false);
  const [askRemove, setAskRemove] = useState(false);
  const draft = useRoleDraft();
  // closed while a save was on its way: the card is saved (the live message shows it), but the form is left alone
  const open = useRef(true);
  useEffect(
    () => () => {
      open.current = false;
    },
    [],
  );
  const set = <K extends keyof RoleCardInput>(k: K, v: RoleCardInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const nameProblem = form.name.trim() ? roleNameProblem(form.name, roles, card?.id ?? null) : null;
  const badEmoji = emojiProblem(form.emoji);
  const canAsk = form.name.trim() !== "" && !busy;

  async function fill() {
    setAskOverwrite(false);
    const d = await draft.write(form.name.trim(), about);
    if (d) setForm((f) => applyDraft(f, d));
  }

  function askAi() {
    if (draftOverwrites(form)) setAskOverwrite(true);
    else void fill();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const problem = roleNameProblem(form.name, roles, card?.id ?? null) ?? emojiProblem(form.emoji);
    if (problem) {
      setError(problem);
      return;
    }
    draft.cancel();
    setBusy(true);
    setError(null);
    try {
      const body = { ...form, name: form.name.trim() };
      const saved = card?.id != null ? await roleApi.update(card.id, body) : await roleApi.create(body);
      if (open.current) onSaved(saved);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  async function remove() {
    if (card?.id == null) return;
    setBusy(true);
    setError(null);
    try {
      await roleApi.remove(card.id);
      if (open.current) onRemoved(card.id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={card ? `✏️ ${card.name} 직무 고치기` : "📇 새 직무 만들기"} onClose={onClose} width={560}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-[1fr_auto] gap-3">
          <div>
            <label className="label" htmlFor="role-name">직무 이름</label>
            <input
              id="role-name"
              className="input"
              value={form.name}
              maxLength={MAX_ROLE_NAME + 10}
              placeholder="예: 마케터, 데이터 분석가"
              onChange={(e) => set("name", e.target.value)}
              disabled={draft.busy}
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="role-emoji">이모지</label>
            <input
              id="role-emoji"
              className="input w-20 text-center text-lg"
              value={form.emoji}
              placeholder={DEFAULT_EMOJI}
              onChange={(e) => set("emoji", e.target.value)}
              disabled={draft.busy}
            />
          </div>
        </div>
        {(nameProblem ?? badEmoji) && (
          <p className="-mt-2 text-xs text-red-600" role="alert">
            {nameProblem ?? badEmoji}
          </p>
        )}
        <div className="-mt-2 flex flex-wrap gap-1">
          {EMOJIS.map((em) => (
            <button
              type="button"
              key={em}
              onClick={() => set("emoji", em)}
              aria-label={`이모지 ${em}`}
              aria-pressed={form.emoji === em}
              disabled={draft.busy}
              className={`rounded-lg border-2 px-1.5 text-lg ${form.emoji === em ? "border-brand bg-[#fff1ec]" : "border-transparent"}`}
            >
              {em}
            </button>
          ))}
        </div>

        <div className="rounded-2xl bg-[#f6f4fa] p-3">
          <label className="label" htmlFor="role-about">✨ AI로 채우기 <span className="font-normal text-ink-soft">(어떤 일을 하나요? 적지 않아도 돼요)</span></label>
          <div className="flex gap-2">
            <input
              id="role-about"
              className="input text-sm"
              value={about}
              maxLength={MAX_ABOUT}
              placeholder="예: 신제품 광고 문구와 SNS 글을 써요"
              onChange={(e) => setAbout(e.target.value)}
              onKeyDown={(e) => {
                // Enter here asks for a draft; it must not submit (save) the card
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (canAsk) askAi();
                }
              }}
              disabled={draft.busy}
            />
            {draft.busy ? (
              <button type="button" className="btn btn-ghost shrink-0 text-sm" onClick={draft.cancel}>
                멈추기
              </button>
            ) : (
              <button type="button" className="btn btn-ghost shrink-0 text-sm" onClick={askAi} disabled={!canAsk}>
                ✨ 채우기
              </button>
            )}
          </div>
          {draft.busy && <p className="mt-1 text-xs text-ink-soft" role="status">✨ 쓰는 중… (claude가 초안을 써요. 1분쯤 걸릴 수 있어요)</p>}
          {!draft.busy && !askOverwrite && (
            <p className="mt-1 text-xs text-ink-soft">이모지·업무 스타일·기본 업무·추천 스킬을 채워요. 고친 뒤 저장해야 직무가 돼요. claude 사용량이 조금 들어요.</p>
          )}
          {askOverwrite && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <span>지금 고른 이모지·업무 스타일·기본 업무·추천 스킬을 AI 초안으로 바꿀까요?</span>
              <button type="button" className="btn btn-primary px-3 py-1 text-sm" onClick={() => void fill()}>바꾸기</button>
              <button type="button" className="btn btn-ghost px-3 py-1 text-sm" onClick={() => setAskOverwrite(false)}>그대로 두기</button>
            </div>
          )}
          {draft.error && (
            <p className="mt-1 text-xs text-red-600" role="alert">
              {draft.error}
            </p>
          )}
        </div>

        <div>
          <label className="label" htmlFor="role-persona">업무 스타일 (시스템 프롬프트에 추가돼요)</label>
          <textarea
            id="role-persona"
            className="input min-h-20 text-sm"
            value={form.persona}
            maxLength={MAX_ROLE_TEXT}
            onChange={(e) => set("persona", e.target.value)}
            disabled={draft.busy}
          />
        </div>
        <div>
          <label className="label" htmlFor="role-routine">🔁 기본 업무</label>
          <textarea
            id="role-routine"
            className="input min-h-24 text-sm"
            value={form.routine}
            maxLength={MAX_ROLE_TEXT}
            placeholder="여러 번 시켜도 의미 있는 일(점검 → 정리 → 보고)이 좋아요."
            onChange={(e) => set("routine", e.target.value)}
            disabled={draft.busy}
          />
        </div>
        <div>
          <span className="label">🧰 추천 스킬 (이 직무로 뽑을 때 미리 보여줘요)</span>
          <fieldset disabled={draft.busy}>
            <SkillPicker value={form.skills} onChange={(ids) => set("skills", ids)} role={form.name} recommendedIds={[]} />
          </fieldset>
        </div>

        {card && <p className="text-xs text-ink-soft">고쳐도 이 직무로 이미 뽑은 직원은 바뀌지 않아요.</p>}
        {error && (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600" role="alert">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {card?.id != null &&
            (askRemove ? (
              <span className="mr-auto flex flex-wrap items-center gap-2 text-sm">
                지울까요? 이 직무로 뽑은 직원은 그대로예요.
                <button type="button" className="btn btn-ghost px-3 py-1 text-sm text-red-600" onClick={() => void remove()} disabled={busy}>
                  지우기
                </button>
                <button type="button" className="btn btn-ghost px-3 py-1 text-sm" onClick={() => setAskRemove(false)}>
                  취소
                </button>
              </span>
            ) : (
              <button type="button" className="btn btn-ghost mr-auto text-sm text-red-600" onClick={() => setAskRemove(true)}>
                🗑 지우기
              </button>
            ))}
          <button type="button" className="btn btn-ghost" onClick={onClose}>닫기</button>
          <button className="btn btn-primary" disabled={busy || draft.busy}>저장</button>
        </div>
      </form>
    </Modal>
  );
}
