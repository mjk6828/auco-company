"use client";

import { useState } from "react";
import { SkillPicker, skillsToSend, useSkills } from "@/features/skill";
import { Modal } from "@/shared/ui";
import { staffApi } from "../api";
import { useRoles } from "../hooks/useRoles";
import { HAIR_STYLES, HAIRS, MODELS, PERMISSIONS, SHIRTS, SKINS, randomLook } from "../model/presets";
import { EMPTY_CARD, MAX_ROLE_CARDS, cardInput, copyOf, findRole, formAsCard, switchRole } from "../model/roles";
import type { Employee, PermissionMode, RoleCard, RoleCardInput } from "../types";
import { Avatar } from "./Avatar";
import { RoleCardDialog } from "./RoleCardDialog";

const NAMES = ["토토", "모찌", "콩이", "보리", "두부", "라떼", "쿠키", "호두", "마루", "구름"];

function Swatches({ colors, value, onChange }: { colors: string[]; value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {colors.map((c) => (
        <button
          type="button"
          key={c}
          onClick={() => onChange(c)}
          className={`h-7 w-7 rounded-full border-2 transition ${value === c ? "scale-110 border-ink" : "border-white shadow"}`}
          style={{ background: c }}
          aria-label={c}
        />
      ))}
    </div>
  );
}

type DialogProps = {
  officeId: number;
  employee?: Employee;
  onClose: () => void;
  onSaved: (e: Employee) => void;
};

/** Hire a new employee (no `employee`) or edit an existing one. */
export function EmployeeDialog(props: DialogProps) {
  const { roles, error, changed, removed } = useRoles();
  const title = props.employee ? `✏️ ${props.employee.name} 정보 수정` : "🙋 새 직원 채용하기";
  if (!roles)
    return (
      <Modal title={title} onClose={props.onClose} width={680}>
        <p className={`text-sm ${error ? "text-red-600" : "text-ink-soft"}`}>{error ?? "직무 불러오는 중…"}</p>
      </Modal>
    );
  return <EmployeeForm {...props} title={title} roles={roles} onRoleSaved={changed} onRoleRemoved={removed} />;
}

function EmployeeForm({
  officeId,
  employee,
  onClose,
  onSaved,
  title,
  roles,
  onRoleSaved,
  onRoleRemoved,
}: DialogProps & {
  title: string;
  roles: RoleCard[];
  onRoleSaved: (r: RoleCard) => void;
  onRoleRemoved: (id: number) => void;
}) {
  const [form, setForm] = useState(() =>
    employee
      ? { ...employee }
      : {
          name: NAMES[Math.floor(Math.random() * NAMES.length)],
          role: roles[0].name,
          role_emoji: roles[0].emoji,
          persona: roles[0].persona,
          routine: roles[0].routine,
          model: "sonnet",
          permission_mode: "acceptEdits" as PermissionMode,
          ...randomLook(),
        },
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // "항상 허용" rules: the owner can only take them away here (they are added by approving with 📌).
  // Remember what was removed, not the whole list: a rule added meanwhile (📌 in another tab) must survive a save.
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set());
  const allowed = (employee?.allowed_tools ?? []).filter((r) => !removed.has(r));
  // 🧰 skills: kept as changes and applied to the employee's latest list on save (like "항상 허용" above)
  const [skillAdded, setSkillAdded] = useState<ReadonlySet<number>>(() => new Set());
  const [skillRemoved, setSkillRemoved] = useState<ReadonlySet<number>>(() => new Set());
  const { skills: library } = useSkills();
  const skillIds = skillsToSend(employee?.skills ?? [], skillAdded, skillRemoved, null, false);
  function pickSkills(next: number[]) {
    const add = new Set(skillAdded);
    const rem = new Set(skillRemoved);
    for (const id of next) {
      if (!skillIds.includes(id)) {
        rem.delete(id);
        add.add(id);
      }
    }
    for (const id of skillIds) {
      if (!next.includes(id)) {
        add.delete(id);
        rem.add(id);
      }
    }
    setSkillAdded(add);
    setSkillRemoved(rem);
  }
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  // Switching role swaps in that role's texts, but never overwrites (or refills) text the user edited themselves.
  const [routineEdited, setRoutineEdited] = useState(false);
  // the role picked last, as it was then: its texts still count as untouched if its card is edited meanwhile
  const [picked, setPicked] = useState<RoleCard | null>(() => (employee ? null : roles[0]));
  function pickRole(role: RoleCard) {
    setForm((f) => ({ ...f, ...switchRole(f, role, roles, routineEdited, picked) }));
    setPicked(role);
  }
  const current = findRole(roles, form.role);
  // an employee whose role is not in the list (its card was removed) can get it back after trying other chips
  const [original] = useState(() => (employee ? { role: employee.role, role_emoji: employee.role_emoji } : null));
  const originalGone = original !== null && !findRole(roles, original.role);
  // 📇 the role card dialog: a new card, an edit, a copy of a built-in role, or this form saved as a card
  // `follow`: switch this form to the saved card (not for "＋ 새 직무" while editing an existing employee)
  const [editing, setEditing] = useState<{ card: RoleCard | null; initial: RoleCardInput; follow: boolean } | null>(null);
  const full = roles.filter((r) => !r.builtin).length >= MAX_ROLE_CARDS;
  const usableSkillIds = skillIds.filter((id) => library?.some((s) => s.id === id && s.status === "active"));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = {
      name: form.name,
      role: form.role,
      role_emoji: form.role_emoji,
      persona: form.persona,
      routine: form.routine,
      model: form.model,
      permission_mode: form.permission_mode,
      skin: form.skin,
      hair: form.hair,
      hair_style: form.hair_style,
      shirt: form.shirt,
      ...(!employee || skillAdded.size > 0 || skillRemoved.size > 0
        ? { skills: skillsToSend(employee?.skills ?? [], skillAdded, skillRemoved, library, !employee) }
        : {}),
      ...(employee && removed.size > 0 ? { allowed_tools: employee.allowed_tools.filter((r) => !removed.has(r)) } : {}),
    };
    try {
      onSaved(employee ? await staffApi.update(employee.id, body) : await staffApi.hire(officeId, body));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const perm = PERMISSIONS.find((p) => p.value === form.permission_mode);

  return (
    <Modal title={title} onClose={onClose} width={680}>
      {editing && (
        <RoleCardDialog
          roles={roles}
          card={editing.card}
          initial={editing.initial}
          onClose={() => setEditing(null)}
          onSaved={(r) => {
            onRoleSaved(r);
            setEditing(null);
            if (editing.follow) pickRole(r);
          }}
          onRemoved={(id) => {
            const gone = roles.find((r) => r.id === id);
            onRoleRemoved(id);
            setEditing(null);
            // the form must not keep a role that no longer exists (unless it is this employee's own, shown as a chip)
            if (gone && form.role === gone.name && !(original && original.role === gone.name)) {
              if (original) setForm((f) => ({ ...f, ...original }));
              else pickRole(roles.find((r) => r.builtin) ?? roles[0]);
            }
          }}
        />
      )}
      <form onSubmit={submit} className="grid gap-6 md:grid-cols-[200px_1fr]">
        {/* look */}
        <div className="space-y-3">
          <div className="flex h-44 items-end justify-center rounded-2xl bg-gradient-to-b from-[#fff4e4] to-[#ffe6cc] pb-3">
            <Avatar {...form} size={96} />
          </div>
          <div>
            <span className="label">피부</span>
            <Swatches colors={SKINS} value={form.skin} onChange={(c) => set("skin", c)} />
          </div>
          <div>
            <span className="label">머리색</span>
            <Swatches colors={HAIRS} value={form.hair} onChange={(c) => set("hair", c)} />
          </div>
          <div>
            <span className="label">머리 모양</span>
            <div className="flex gap-1.5">
              {HAIR_STYLES.map((s) => (
                <button
                  type="button"
                  key={s}
                  onClick={() => set("hair_style", s)}
                  className={`rounded-xl border-2 bg-white p-0.5 ${form.hair_style === s ? "border-brand" : "border-line"}`}
                >
                  <Avatar {...form} hair_style={s} size={30} />
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="label">옷 색</span>
            <Swatches colors={SHIRTS} value={form.shirt} onChange={(c) => set("shirt", c)} />
          </div>
          <button type="button" className="btn btn-ghost w-full text-sm" onClick={() => setForm((f) => ({ ...f, ...randomLook() }))}>
            🎲 랜덤 꾸미기
          </button>
        </div>

        {/* job */}
        <div className="space-y-4">
          <div>
            <label className="label" htmlFor="emp-name">이름</label>
            <input id="emp-name" className="input" value={form.name} onChange={(e) => set("name", e.target.value)} required />
          </div>
          <div>
            <span className="label">직무</span>
            <div className="flex flex-wrap gap-1.5">
              {roles.map((r) => (
                <button
                  type="button"
                  key={r.id ?? `builtin-${r.name}`}
                  onClick={() => pickRole(r)}
                  aria-pressed={current === r}
                  className={`rounded-full border-2 px-3 py-1 text-sm ${current === r ? "border-brand bg-[#fff1ec]" : "border-line bg-white"}`}
                >
                  {r.emoji} {r.name}
                </button>
              ))}
              {originalGone && (
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, ...original }))}
                  aria-pressed={form.role === original.role}
                  title="지금 직무 (직무 목록에는 없어요)"
                  className={`rounded-full border-2 px-3 py-1 text-sm ${form.role === original.role ? "border-brand bg-[#fff1ec]" : "border-line bg-white"}`}
                >
                  {original.role_emoji} {original.role}
                </button>
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs">
              <button
                type="button"
                className="text-brand hover:underline disabled:text-ink-soft disabled:no-underline"
                disabled={full}
                title={full ? `직무는 ${MAX_ROLE_CARDS}개까지 만들 수 있어요. 안 쓰는 직무를 지워 주세요.` : undefined}
                onClick={() => setEditing({ card: null, initial: EMPTY_CARD, follow: !employee })}
              >
                ＋ 새 직무
              </button>
              {current && !current.builtin && (
                <button type="button" className="text-brand hover:underline" onClick={() => setEditing({ card: current, initial: cardInput(current), follow: true })}>
                  ✏️ {current.name} 직무 고치기
                </button>
              )}
              {current?.builtin && (
                <button type="button" className="text-brand hover:underline" disabled={full} onClick={() => setEditing({ card: null, initial: copyOf(current, roles), follow: true })}>
                  📋 {current.name} 복제해서 고치기
                </button>
              )}
              <button
                type="button"
                className="text-brand hover:underline"
                title="지금 적힌 업무 스타일·기본 업무·스킬로 직무를 만들거나 고쳐요"
                onClick={() => setEditing({ ...formAsCard(form, usableSkillIds, roles), follow: true })}
              >
                📇 지금 내용으로 직무 저장
              </button>
            </div>
          </div>
          <div>
            <label className="label" htmlFor="emp-persona">업무 스타일 (시스템 프롬프트에 추가돼요)</label>
            <textarea id="emp-persona" className="input min-h-24 text-sm" value={form.persona} onChange={(e) => set("persona", e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="emp-routine">🔁 기본 업무 (직원 패널의 ▶ 버튼으로 바로 시킬 수 있어요)</label>
            <textarea
              id="emp-routine"
              className="input min-h-20 text-sm"
              maxLength={4000}
              value={form.routine}
              placeholder="비워 두면 기본 업무 없이 지시만 받아요."
              onChange={(e) => {
                setRoutineEdited(true);
                set("routine", e.target.value);
              }}
            />
            <p className="mt-1 text-xs text-ink-soft">여러 번 시켜도 의미 있는 일(점검 → 정리 → 보고)이 좋아요.</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="emp-model">두뇌 (모델)</label>
              <select id="emp-model" className="input" value={form.model} onChange={(e) => set("model", e.target.value)}>
                {MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="emp-perm">권한</label>
              <select id="emp-perm" className="input" value={form.permission_mode} onChange={(e) => set("permission_mode", e.target.value as PermissionMode)}>
                {PERMISSIONS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </div>
          </div>
          {perm && <p className="-mt-2 text-xs text-ink-soft">{perm.hint}</p>}
          <div>
            <span className="label">🧰 스킬</span>
            <SkillPicker value={skillIds} onChange={pickSkills} role={form.role} recommendedIds={current?.recommended_skills ?? []} />
          </div>
          {employee && employee.allowed_tools.length > 0 && (
            <div>
              <span className="label">📌 묻지 않고 바로 하는 것 (항상 허용)</span>
              {allowed.length === 0 ? (
                <p className="text-xs text-ink-soft">모두 지웠어요. 저장하면 다음부터 다시 물어봐요.</p>
              ) : (
                <ul className="max-h-36 space-y-1 overflow-y-auto">
                  {allowed.map((rule) => (
                    <li key={rule} className="flex items-center gap-2 rounded-xl bg-[#f6f4fa] px-2 py-1">
                      <span className="min-w-0 flex-1 truncate font-mono text-xs" title={rule}>{rule}</span>
                      <button
                        type="button"
                        className="text-ink-soft hover:text-ink"
                        onClick={() => setRemoved((set) => new Set(set).add(rule))}
                        aria-label={`${rule} 항상 허용 지우기`}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn btn-ghost" onClick={onClose}>취소</button>
            <button className="btn btn-primary" disabled={busy}>{employee ? "저장" : "채용하기"}</button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
