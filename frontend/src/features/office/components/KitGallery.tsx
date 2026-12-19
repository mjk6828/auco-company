"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { workflowApi } from "@/features/workflow";
import { Modal } from "@/shared/ui";
import { officeApi } from "../api";
import { useAccess } from "../hooks/useAccess";
import { useKits } from "../hooks/useKits";
import { docToInstall, draftProblem, recipeBlanks, scheduleInputs, scheduleInputsProblem } from "../model/kitDraft";
import { MAX_BRIEF, kitSummary, publishChip, suggestedFolder } from "../model/kits";
import type { AccessKit, Kit, KitDoc, KitDraft, KitMade } from "../types";
import { DraftRecipe, DraftSchedule, DraftTeam } from "./KitDraftParts";
import { FolderPicker } from "./FolderPicker";

/** How long "팀은 만들었어요…" stays before going to the team when the schedule could not be made. */
const SCHEDULE_NOTE_MS = 3000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

/**
 * 🎁 미리 보기: change the name, icon, 일 메모 and folder, see who is hired and which recipes come, then 만들기.
 * With `draft` (✨ 말로 만들기) the employees, steps and the suggested schedule are shown unfolded and editable too,
 * and the changed kit document is what gets made.
 */
export function KitPreviewDialog({
  kit,
  draft,
  onRedo,
  onClose,
  onMade,
}: {
  kit: Kit;
  draft?: KitDraft;
  /** ✨ back to the wish window (draft only). */
  onRedo?: () => void;
  onClose: () => void;
  onMade: (officeId: number) => void;
}) {
  const [name, setName] = useState(kit.name);
  const [icon, setIcon] = useState(kit.icon);
  const [brief, setBrief] = useState(kit.brief);
  // null: the new folder the app makes
  const [workdir, setWorkdir] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // ✨ draft only: the document the owner is changing, and the suggested schedule (off until ticked)
  const [doc, setDoc] = useState<KitDoc | null>(draft?.kit.doc ?? null);
  const [planOn, setPlanOn] = useState(false);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const access = useAccess();
  const folder = workdir ?? suggestedFolder(kit, name);
  const missingFolder = kit.own_folder && !workdir;
  const plan = draft?.schedule ?? null;
  const planBlanks = doc && doc.recipes[0] ? recipeBlanks(doc.recipes[0]) : [];
  const planProblem = plan && planOn ? scheduleInputsProblem(planBlanks, inputs) : null;
  const blocked = missingFolder ? "폴더를 먼저 골라 주세요" : ((doc && draftProblem(doc)) ?? planProblem);

  async function make(e: React.FormEvent) {
    e.preventDefault();
    if (busy || blocked) return;
    setBusy(true);
    setError(null);
    const basics = { name: name.trim(), icon: icon.trim(), brief: brief === kit.brief ? null : brief, workdir };
    let made: KitMade;
    try {
      made = doc ? await officeApi.installDoc(docToInstall(doc), basics) : await officeApi.installKit(kit.id, basics);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
      return;
    }
    if (plan && planOn) {
      // the team is made either way; a schedule that fails is said here, then we still go to the team
      try {
        const recipe = made.workflow_ids[0];
        if (recipe === undefined) throw new Error("no recipe");
        await workflowApi.addSchedule(recipe, {
          days: plan.days,
          at: plan.at,
          inputs: scheduleInputs(planBlanks, inputs),
          enabled: true,
        });
      } catch {
        setNote("팀은 만들었어요. 예약은 레시피 화면에서 다시 해 주세요. 곧 팀 화면으로 가요…");
        await sleep(SCHEDULE_NOTE_MS);
      }
    }
    onMade(made.office_id);
  }

  return (
    <Modal title={draft ? `✨ ${kit.name} 초안` : `🎁 ${kit.name} 미리 보기`} onClose={busy ? () => {} : onClose} width={draft ? 720 : 620} sticky={!!draft}>
      <form onSubmit={make} className="space-y-4">
        <p className="text-sm text-ink-soft">
          {kit.goal}. 아래를 고친 뒤 <b>만들기</b>를 누르면 사무실·직원·레시피가 한 번에 생겨요. 그 전에는 아무것도 만들지 않아요.
        </p>
        {draft && (
          <p className="rounded-xl bg-[#fff3d6] px-3 py-2 text-sm">
            🤖 AI가 쓴 초안이에요. 직원에게 그대로 지시가 되니 한 번 읽어 봐 주세요.
          </p>
        )}
        {draft?.advice && (
          <p className="rounded-xl bg-cream px-3 py-2 text-sm">
            💬 {draft.advice}
          </p>
        )}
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

        {doc ? (
          <>
            <DraftTeam doc={doc} access={access.length ? access : accessFallback(kit)} onChange={setDoc} />
            <div>
              <span className="label">📋 레시피 {doc.recipes.length}개</span>
              <div className="space-y-3">
                {doc.recipes.map((_, i) => (
                  <DraftRecipe key={i} doc={doc} index={i} onChange={setDoc} />
                ))}
              </div>
            </div>
            {plan && doc.recipes[0] && (
              <DraftSchedule
                schedule={plan}
                on={planOn}
                onToggle={setPlanOn}
                blanks={planBlanks}
                fields={doc.recipes[0].fields}
                inputs={inputs}
                onInput={(b, v) => setInputs((had) => ({ ...had, [b]: v }))}
              />
            )}
          </>
        ) : (
          <KitContents kit={kit} />
        )}

        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
        {note && <p className="rounded-xl bg-[#fff3d6] px-3 py-2 text-sm" role="status">{note}</p>}
        {planProblem && <p className="text-right text-xs text-ink-soft">{planProblem}</p>}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          {onRedo && (
            <button type="button" className="btn btn-ghost mr-auto" onClick={onRedo} disabled={busy}>
              ↩ 다시 만들기
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>취소</button>
          <button className="btn btn-primary" disabled={busy || !!blocked} title={blocked ?? undefined}>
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

/** Before /api/access answers: the labels the preview already has. */
function accessFallback(kit: Kit): AccessKit[] {
  const seen = new Map(kit.roles.map((r) => [r.access, { key: r.access, label: r.access_label, about: "" }]));
  return [...seen.values()];
}

/** An app kit's people and recipes, as a short list (a kit file was written by the app's makers). */
function KitContents({ kit }: { kit: Kit }) {
  return (
    <>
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
          {kit.recipes.map((r) => {
            const chip = publishChip(r);
            return (
              <li key={r.title} className="rounded-xl bg-white px-3 py-1.5 text-sm shadow-sm">
                <span className="font-display">{r.title}</span>
                <span className="ml-2 text-xs text-ink-soft">{r.steps}단계</span>
                {chip && (
                  <span className="ml-2 rounded-full bg-[#eef6ff] px-2 text-xs text-[#2f7fc1]" title={chip.title}>
                    {chip.label}
                  </span>
                )}
                {r.about && <span className="block text-xs text-ink-soft">{r.about}</span>}
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}
