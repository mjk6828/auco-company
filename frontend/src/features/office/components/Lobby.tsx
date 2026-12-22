"use client";

import { type Totals, UsageChip, pair, useUsageSummary } from "@/features/usage";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SkillLibrary } from "@/features/skill";
import { Avatar } from "@/features/staff";
import { Modal } from "@/shared/ui";
import { officeApi } from "../api";
import { useOffices } from "../hooks/useOffices";
import { MAX_DIVISIONS, groupOffices } from "../model/divisions";
import { theme } from "../model/themes";
import type { Division, Health, KitDraft, OfficeSummary } from "../types";
import { CreateOfficeDialog } from "./CreateOfficeDialog";
import { DivisionHeader, DivisionPicker, NewDivision } from "./DivisionPanel";
import { KitGallery, KitPreviewDialog } from "./KitGallery";
import { KitWishDialog } from "./KitWishDialog";

function HealthBadge({ health, error }: { health: Health | null; error: string | null }) {
  if (error) return <span className="rounded-full bg-[#ffeaea] px-3 py-1 text-sm text-[#d14b4b]">🔌 백엔드 꺼짐</span>;
  if (!health) return <span className="rounded-full bg-white px-3 py-1 text-sm text-ink-soft">확인 중…</span>;
  if (!health.claude.path)
    return <span className="rounded-full bg-[#fff4d6] px-3 py-1 text-sm text-[#b58300]">⚠ claude CLI를 찾을 수 없어요</span>;
  return (
    <span className="rounded-full bg-white px-3 py-1 text-sm text-ink-soft shadow-sm" title={health.claude.path}>
      🟢 {health.claude.version}
    </span>
  );
}

function OfficeCard({
  office,
  divisions,
  onDeleted,
  onMoved,
  week,
}: {
  office: OfficeSummary;
  divisions: Division[];
  /** 💰 what it used this week (none: nothing, or not loaded yet) */
  week?: Totals;
  onDeleted: () => void;
  onMoved: () => void;
}) {
  const t = theme(office.theme);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove(e: React.MouseEvent) {
    e.preventDefault();
    if (!confirm) return setConfirm(true);
    try {
      await officeApi.remove(office.id);
      onDeleted();
    } catch (err) {
      setError((err as Error).message);
      setConfirm(false);
    }
  }

  return (
    <Link
      href={`/office/${office.id}`}
      className="card group block overflow-hidden transition hover:-translate-y-1"
      onMouseLeave={() => setConfirm(false)}
    >
      <div
        className="relative flex h-32 items-end justify-center gap-1 px-3 pb-3"
        style={{
          background: `repeating-conic-gradient(${t.floorA} 0 25%, ${t.floorB} 0 50%) 0 0/32px 32px`,
          borderBottom: `6px solid ${t.wall}`,
        }}
      >
        <div className="absolute inset-x-0 top-0 h-7" style={{ background: t.wall }} />
        {office.employees.length === 0 ? (
          <span className="mb-6 text-sm text-ink-soft">텅 빈 사무실 🪑</span>
        ) : (
          office.employees.slice(0, 8).map((e) => (
            <div key={e.id} className="relative">
              {e.status === "working" && <span className="absolute -top-3 left-1/2 -translate-x-1/2 text-xs">⌨️</span>}
              <Avatar {...e} size={30} typing={e.status === "working"} sad={e.status === "error"} />
            </div>
          ))
        )}
      </div>
      <div className="flex items-center gap-2 p-4">
        <div className="min-w-0 flex-1">
          <div className="font-display text-lg" style={{ color: t.accent }}>
            <span aria-hidden>{office.icon || "🏠"}</span> {office.name}
          </div>
          {office.blurb && <div className="line-clamp-2 text-sm">{office.blurb}</div>}
          <div className="truncate font-mono text-xs text-ink-soft" title={office.workdir}>{office.workdir}</div>
          <div className="mt-1 text-sm text-ink-soft">
            👥 {office.headcount}명 · {office.working > 0 ? `⌨️ ${office.working}명 일하는 중` : "🌿 한가해요"}
          </div>
          {week && week.count > 0 && (
            <div className="text-xs text-ink-soft" title="최근 7일 · API 요금 기준 어림값">
              💰 이번 주 {pair(week)}
            </div>
          )}
          <DivisionPicker office={office} divisions={divisions} onMoved={onMoved} />
          {error && <div className="mt-1 text-xs text-red-500">{error}</div>}
        </div>
        <button
          onClick={remove}
          className={`shrink-0 rounded-xl px-2 py-1 text-xs transition ${confirm ? "bg-[#ffeaea] text-[#d14b4b]" : "text-ink-soft opacity-0 group-hover:opacity-100 hover:bg-[#f0eef5]"}`}
        >
          {confirm ? "정말 닫을까요?" : "🗑"}
        </button>
      </div>
    </Link>
  );
}

export function Lobby() {
  const router = useRouter();
  const { offices, divisions, health, error, reload: load } = useOffices();
  const { summary: usage, reload: reloadUsage } = useUsageSummary(null, 7, !error); // 💰 the chip and each card's week
  const weekOf = (id: number) => usage?.offices.find((r) => r.key === String(id))?.totals;
  const [creating, setCreating] = useState(false);
  const [library, setLibrary] = useState(false);
  const [gallery, setGallery] = useState(false);
  // ✨ 말로 만들기: the wish window (its text, kept for 다시 만들기), then the draft's preview
  const [wish, setWish] = useState<string | null>(null);
  const [drafted, setDrafted] = useState<{ draft: KitDraft; goal: string } | null>(null);
  const empty = offices !== null && offices.length === 0;

  const total = offices?.reduce((n, o) => n + o.headcount, 0) ?? 0;
  const working = offices?.reduce((n, o) => n + o.working, 0) ?? 0;

  return (
    <div className="mx-auto w-full max-w-6xl flex-1 p-6 md:p-10">
      <header className="mb-8 flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <h1 className="font-display text-4xl">
            <span className="text-brand">auco</span>-company 🏢
          </h1>
          <p className="mt-1 text-ink-soft">AI 직원들이 내 컴퓨터에서 진짜로 일하는 작은 회사</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-white px-3 py-1 text-sm shadow-sm">👥 직원 {total}명</span>
          <span className="rounded-full bg-white px-3 py-1 text-sm shadow-sm">⌨️ {working}명 일하는 중</span>
          <HealthBadge health={health} error={error} />
          {!error && <UsageChip officeId={null} days={7} source={{ summary: usage, reload: reloadUsage }} />}
          <button className="btn btn-ghost" onClick={() => setLibrary(true)} disabled={!!error} title="직원에게 붙일 스킬을 들여오고 검토해요">
            🧰 스킬 보관함
          </button>
        </div>
      </header>

      {error && (
        <div className="card mb-6 p-5">
          <p className="font-display text-lg">🔌 백엔드에 연결할 수 없어요</p>
          <p className="mt-1 text-sm text-ink-soft">
            <code className="rounded bg-cream px-1">backend</code> 폴더에서 서버를 켠 뒤 새로고침 해주세요.
          </p>
          <button className="btn btn-ghost mt-3" onClick={load}>다시 시도</button>
        </div>
      )}

      {!error && (
        <section className="card mb-8 p-6" aria-labelledby="lobby-start">
          <h2 id="lobby-start" className="font-display text-2xl">어떤 일을 맡길까요?</h2>
          <p className="mt-1 text-sm text-ink-soft">사무실 하나 = 맡긴 일 하나. 예시를 복사해 내 일에 맞게 고쳐 쓰면 가장 쉬워요.</p>
          <div className="mt-4 flex flex-wrap items-start gap-2">
            <button type="button" className="btn btn-primary" onClick={() => setGallery(true)}>
              🎁 예시에서 시작
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setWish("")}
              title="한두 문장으로 사무실·직원·레시피 초안을 만들어요"
            >
              ✨ 말로 만들기
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setCreating(true)}>
              ＋ 빈 사무실
            </button>
          </div>
          {empty && (
            <div className="mt-5">
              <h3 className="mb-2 font-display text-lg">🎁 예시에서 시작</h3>
              <KitGallery />
            </div>
          )}
        </section>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="flex-1 font-display text-xl text-ink-soft">🗂 내 일</h2>
        {!error && divisions.length < MAX_DIVISIONS && <NewDivision onCreated={load} />}
      </div>
      {offices &&
        groupOffices(offices, divisions)
          .filter((g) => g.division)
          .map((g) => (
            <section key={g.division!.id} className="mb-8">
              <DivisionHeader division={g.division!} offices={offices} onChanged={load} />
              {g.offices.length === 0 ? (
                <p className="rounded-2xl border-2 border-dashed border-line p-4 text-sm text-ink-soft">
                  아직 팀이 없어요. 팀 카드 아래의 🏢 칸에서 이 본부를 골라 넣어 주세요.
                </p>
              ) : (
                <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {g.offices.map((o) => (
                    <OfficeCard key={o.id} office={o} divisions={divisions} onDeleted={load} onMoved={load} week={weekOf(o.id)} />
                  ))}
                </div>
              )}
            </section>
          ))}
      {divisions.length > 0 && <h2 className="mb-3 font-display text-lg text-ink-soft">본부 없는 팀</h2>}
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {offices &&
          groupOffices(offices, divisions)
            .filter((g) => !g.division)
            .flatMap((g) => g.offices)
            .map((o) => (
              <OfficeCard key={o.id} office={o} divisions={divisions} onDeleted={load} onMoved={load} week={weekOf(o.id)} />
            ))}
        <button
          onClick={() => setCreating(true)}
          disabled={!!error}
          className="flex min-h-[220px] flex-col items-center justify-center gap-2 rounded-[20px] border-2 border-dashed border-[#d9ccb6] text-ink-soft transition hover:-translate-y-1 hover:border-brand hover:text-brand disabled:opacity-40"
        >
          <span className="text-4xl">＋</span>
          <span className="font-display text-lg">빈 사무실 만들기</span>
          <span className="text-xs">사무실 하나 = 작업 폴더 하나</span>
        </button>
      </div>

      {library && <SkillLibrary onClose={() => setLibrary(false)} />}
      {gallery && (
        <Modal title="🎁 예시에서 시작" onClose={() => setGallery(false)} width={860}>
          <p className="mb-4 text-sm text-ink-soft">고르면 미리 보기가 열려요. 이름·메모·폴더를 고친 뒤 만들기를 눌러야 생겨요.</p>
          <KitGallery />
        </Modal>
      )}
      {wish !== null && (
        <KitWishDialog
          initialGoal={wish}
          onClose={() => setWish(null)}
          onDrafted={(draft, goal) => {
            setWish(null);
            setDrafted({ draft, goal });
          }}
        />
      )}
      {drafted && (
        <KitPreviewDialog
          kit={drafted.draft.kit}
          draft={drafted.draft}
          onRedo={() => {
            setWish(drafted.goal);
            setDrafted(null);
          }}
          onClose={() => setDrafted(null)}
          onMade={(id) => router.push(`/office/${id}`)}
        />
      )}
      {creating && (
        <CreateOfficeDialog onClose={() => setCreating(false)} onCreated={(id) => router.push(`/office/${id}`)} />
      )}
    </div>
  );
}
