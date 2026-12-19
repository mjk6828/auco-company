"use client";

import {
  DRAFT_MODELS,
  MAX_ABOUT,
  MAX_EXAMPLE,
  MAX_HINT,
  MAX_INPUT,
  MAX_PERSONA,
  MAX_PROMPT,
  MAX_ROLE_NAME,
  MAX_ROLE_TITLE,
  MAX_TITLE,
  idleRoles,
  roleTitle,
  recipeBlanks,
  scheduleLabel,
  setGuide,
  setRecipeText,
  setRole,
  setStep,
  stepsInOrder,
} from "../model/kitDraft";
import type { AccessKit, KitDoc } from "../types";

// The ✨ draft's parts in the 🎁 preview: everything the AI wrote that becomes an instruction is shown unfolded and
// editable (as plain text). Ids and keys are never changed; steps and employees are not added or removed here.

/** 🙋 each employee: name, title, emoji, 업무 스타일, 권한 묶음, model. */
export function DraftTeam({
  doc,
  access,
  onChange,
}: {
  doc: KitDoc;
  /** The 권한 묶음 to pick from (fallback labels while loading). */
  access: AccessKit[];
  onChange: (doc: KitDoc) => void;
}) {
  const idle = new Set(idleRoles(doc).map((r) => r.key));
  return (
    <div>
      <span className="label">🙋 채용할 직원 {doc.roles.length}명</span>
      <ul className="space-y-3">
        {doc.roles.map((r) => {
          const id = `draft-role-${r.key}`;
          const about = access.find((a) => a.key === r.access)?.about;
          const models = DRAFT_MODELS.includes(r.model) ? DRAFT_MODELS : [...DRAFT_MODELS, r.model];
          return (
            <li key={r.key} className="space-y-2 rounded-2xl bg-white p-3 shadow-sm">
              <div className="flex gap-2">
                <div className="w-16 shrink-0">
                  <label className="label" htmlFor={`${id}-emoji`}>이모지</label>
                  <input
                    id={`${id}-emoji`}
                    className="input text-center"
                    value={r.emoji}
                    maxLength={8}
                    onChange={(e) => onChange(setRole(doc, r.key, { emoji: e.target.value }))}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <label className="label" htmlFor={`${id}-name`}>이름</label>
                  <input
                    id={`${id}-name`}
                    className="input"
                    value={r.name}
                    maxLength={MAX_ROLE_NAME}
                    onChange={(e) => onChange(setRole(doc, r.key, { name: e.target.value }))}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <label className="label" htmlFor={`${id}-role`}>직무</label>
                  <input
                    id={`${id}-role`}
                    className="input"
                    value={r.role}
                    maxLength={MAX_ROLE_TITLE}
                    onChange={(e) => onChange(setRole(doc, r.key, { role: roleTitle(e.target.value) }))}
                  />
                </div>
              </div>
              <div>
                <label className="label" htmlFor={`${id}-persona`}>업무 스타일</label>
                <textarea
                  id={`${id}-persona`}
                  className="input min-h-20 text-sm"
                  value={r.persona}
                  maxLength={MAX_PERSONA}
                  onChange={(e) => onChange(setRole(doc, r.key, { persona: e.target.value }))}
                />
                <p className="mt-0.5 text-xs text-ink-soft">이 직원이 늘 따르는 지시가 돼요.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <div className="min-w-0 flex-1">
                  <label className="label" htmlFor={`${id}-access`}>🔑 권한 묶음</label>
                  <select
                    id={`${id}-access`}
                    className="input"
                    value={r.access}
                    aria-describedby={about ? `${id}-access-about` : undefined}
                    onChange={(e) => onChange(setRole(doc, r.key, { access: e.target.value }))}
                  >
                    {access.length === 0 && <option value={r.access}>{r.access}</option>}
                    {access.map((a) => (
                      <option key={a.key} value={a.key}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="w-32 shrink-0">
                  <label className="label" htmlFor={`${id}-model`}>모델</label>
                  <select
                    id={`${id}-model`}
                    className="input"
                    value={r.model}
                    onChange={(e) => onChange(setRole(doc, r.key, { model: e.target.value }))}
                  >
                    {models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {about && (
                <p id={`${id}-access-about`} className="text-xs text-ink-soft">
                  {about}
                </p>
              )}
              {idle.has(r.key) && (
                <p className="rounded-xl bg-[#fff3d6] px-3 py-1 text-xs">이 직원은 맡은 단계가 없어요. 그래도 채용은 돼요.</p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** 📋 the recipe: title, one line, each step (who, 지시, ✋), and each blank's 안내·예시. */
export function DraftRecipe({ doc, index, onChange }: { doc: KitDoc; index: number; onChange: (doc: KitDoc) => void }) {
  const recipe = doc.recipes[index];
  const blanks = recipeBlanks(recipe);
  const id = `draft-recipe-${index}`;
  return (
    <div className="space-y-2 rounded-2xl bg-white p-3 shadow-sm">
      <div>
        <label className="label" htmlFor={`${id}-title`}>📋 레시피 이름</label>
        <input
          id={`${id}-title`}
          className="input"
          value={recipe.title}
          maxLength={MAX_TITLE}
          onChange={(e) => onChange(setRecipeText(doc, index, { title: e.target.value }))}
        />
      </div>
      <div>
        <label className="label" htmlFor={`${id}-about`}>한 줄 설명</label>
        <input
          id={`${id}-about`}
          className="input"
          value={recipe.about}
          maxLength={MAX_ABOUT}
          onChange={(e) => onChange(setRecipeText(doc, index, { about: e.target.value }))}
        />
      </div>
      <ol className="space-y-2">
        {stepsInOrder(recipe).map((n, i) => {
          const sid = `${id}-${n.id}`;
          return (
            <li key={n.id} className="space-y-1.5 rounded-xl bg-cream p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-white px-2 py-0.5 font-display text-sm">{i + 1}단계</span>
                <label className="sr-only" htmlFor={`${sid}-role`}>{i + 1}단계를 맡을 직원</label>
                <select
                  id={`${sid}-role`}
                  className="input !w-auto !py-1 text-sm"
                  value={n.role}
                  onChange={(e) => onChange(setStep(doc, index, n.id, { role: e.target.value }))}
                >
                  {doc.roles.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.emoji} {r.name || "(이름 없음)"}
                    </option>
                  ))}
                </select>
                {recipe.deliverable === n.id && <span className="text-xs text-ink-soft">🎁 결과물</span>}
              </div>
              <label className="sr-only" htmlFor={`${sid}-prompt`}>{i + 1}단계 지시</label>
              <textarea
                id={`${sid}-prompt`}
                className="input min-h-20 text-sm"
                value={n.prompt}
                maxLength={MAX_PROMPT}
                onChange={(e) => onChange(setStep(doc, index, n.id, { prompt: e.target.value }))}
              />
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={n.confirm}
                  onChange={(e) => onChange(setStep(doc, index, n.id, { confirm: e.target.checked }))}
                />
                ✋ 결과를 보고 다음으로
              </label>
            </li>
          );
        })}
      </ol>
      {blanks.length > 0 && (
        <div>
          <span className="label">✏️ 돌릴 때 채울 칸</span>
          <p className="mb-1 text-xs text-ink-soft">지시의 {"{이름}"}이 칸이 돼요. 돌릴 때 보일 안내와 예시예요.</p>
          <ul className="space-y-1.5">
            {blanks.map((b) => {
              const g = recipe.fields[b] ?? { hint: "", example: "" };
              const fid = `${id}-field-${blanks.indexOf(b)}`;
              return (
                <li key={b} className="flex flex-wrap items-center gap-2">
                  <span className="w-20 shrink-0 truncate font-display text-sm" title={b}>{b}</span>
                  <label className="sr-only" htmlFor={`${fid}-hint`}>{b} 안내</label>
                  <input
                    id={`${fid}-hint`}
                    className="input min-w-0 flex-1 !py-1 text-sm"
                    placeholder="안내"
                    value={g.hint}
                    maxLength={MAX_HINT}
                    onChange={(e) => onChange(setGuide(doc, index, b, { hint: e.target.value }))}
                  />
                  <label className="sr-only" htmlFor={`${fid}-example`}>{b} 예시</label>
                  <input
                    id={`${fid}-example`}
                    className="input min-w-0 flex-1 !py-1 text-sm"
                    placeholder="예시"
                    value={g.example}
                    maxLength={MAX_EXAMPLE}
                    onChange={(e) => onChange(setGuide(doc, index, b, { example: e.target.value }))}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/** ⏰ the suggested time: off unless ticked; on, every blank needs a value (nobody is asked at a scheduled run). */
export function DraftSchedule({
  schedule,
  on,
  onToggle,
  blanks,
  fields,
  inputs,
  onInput,
}: {
  schedule: { days: number[]; at: string };
  on: boolean;
  onToggle: (on: boolean) => void;
  blanks: string[];
  fields: KitDoc["recipes"][number]["fields"];
  inputs: Record<string, string>;
  onInput: (blank: string, value: string) => void;
}) {
  return (
    <div className="space-y-2 rounded-2xl bg-[#eef6ff] p-3">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked)} />
        ⏰ <b>{scheduleLabel(schedule)}</b>에 돌릴까요?
      </label>
      {on && blanks.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs text-ink-soft">예약해 둔 때는 물어볼 사람이 없어서, 칸을 미리 채워 둬요.</p>
          {blanks.map((b, i) => (
            <div key={b} className="flex items-center gap-2">
              <label className="w-20 shrink-0 truncate font-display text-sm" htmlFor={`draft-plan-${i}`} title={b}>
                {b}
              </label>
              <input
                id={`draft-plan-${i}`}
                className="input min-w-0 flex-1 !py-1 text-sm"
                required
                maxLength={MAX_INPUT}
                placeholder={fields[b]?.example || fields[b]?.hint || b}
                value={inputs[b] ?? ""}
                onChange={(e) => onInput(b, e.target.value)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
