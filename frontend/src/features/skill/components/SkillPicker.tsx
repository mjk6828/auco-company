"use client";

import { useSkills } from "../hooks/useSkills";
import { MAX_SKILLS_PER_EMPLOYEE, recommendedFor, toggleSkill } from "../model/library";

/** Choose an employee's 🧰 skills from the reviewed ones in the library (for the hire/edit dialog). */
export function SkillPicker({
  value,
  onChange,
  role,
  recommendedIds,
}: {
  value: readonly number[];
  onChange: (ids: number[]) => void;
  /** the role's name, for the "⭐ … 추천" label */
  role: string;
  /** the role's recommended skills (from the role list) */
  recommendedIds: readonly number[];
}) {
  const { skills, error } = useSkills();
  if (error) return <p className="text-xs text-red-600">{error}</p>;
  if (!skills) return <p className="text-xs text-ink-soft">스킬 불러오는 중…</p>;

  const usable = skills.filter((s) => s.status === "active");
  // attached ones that are off or gone back to review stay visible so they can be taken off
  const attachedOther = skills.filter((s) => s.status !== "active" && value.includes(s.id));
  const known = new Set(skills.map((s) => s.id));
  const deleted = value.filter((id) => !known.has(id)); // removed from the library: shown so they can be taken off
  const recommended = recommendedFor(recommendedIds, skills); // stay in place when picked, so the chip does not jump
  const full = value.length >= MAX_SKILLS_PER_EMPLOYEE;

  if (usable.length === 0 && attachedOther.length === 0 && deleted.length === 0)
    return (
      <p className="text-xs text-ink-soft">
        아직 쓸 수 있는 스킬이 없어요. 로비나 사무실 위쪽의 🧰 스킬 보관함에서 들여오고 검토해 주세요.
      </p>
    );

  const chip = (id: number, label: string, extra = "") => {
    const on = value.includes(id);
    return (
      <button
        type="button"
        key={id}
        onClick={() => onChange(toggleSkill(value, id))}
        disabled={!on && full}
        aria-pressed={on}
        className={`rounded-full border-2 px-3 py-1 text-sm disabled:opacity-40 ${on ? "border-brand bg-[#fff1ec]" : "border-line bg-white"}`}
      >
        {on ? "✔ " : ""}
        {label}
        {extra}
      </button>
    );
  };

  return (
    <div className="space-y-2">
      {recommended.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-ink-soft">⭐ {role}에게 추천:</span>
          {recommended.map((s) => chip(s.id, s.name))}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {usable.filter((s) => !recommended.includes(s)).map((s) => chip(s.id, s.name))}
        {attachedOther.map((s) => chip(s.id, s.name, s.status === "disabled" ? " (꺼 둠)" : " (검토 대기)"))}
        {deleted.map((id) => chip(id, `#${id}`, " (지워진 스킬)"))}
      </div>
      <p className="text-xs text-ink-soft">
        {value.length}/{MAX_SKILLS_PER_EMPLOYEE}개 · 업무를 할 때 맞는 스킬을 먼저 써요. 꺼 둔 스킬은 업무에서 빠져요.
      </p>
    </div>
  );
}
