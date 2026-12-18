"use client";

import { useState } from "react";
import { skillApi } from "../api";
import { useSkillDetail } from "../hooks/useSkillDetail";
import { SOURCE_LABEL, STATUS_LABEL, formatSize, revealHidden, shortHash, splitStripped } from "../model/library";
import type { Skill, SkillFile } from "../types";

function Risks({ keys, hasScripts }: { keys: string[]; hasScripts: boolean }) {
  const { risky, other } = splitStripped(keys);
  if (risky.length === 0 && other.length === 0 && !hasScripts) return null;
  return (
    <div className="space-y-1.5">
      {risky.map((r) => (
        <p key={r.key} className="rounded-xl bg-[#ffeaea] px-3 py-1.5 text-xs text-[#b33c3c]">
          ⚠️ <code className="font-mono">{r.key}</code> — {r.why}. 이 설정은 빼고 보관했어요.
        </p>
      ))}
      {hasScripts && (
        <p className="rounded-xl bg-[#fff4d6] px-3 py-1.5 text-xs text-[#8a6400]">
          📜 실행할 수 있는 파일(⚙️, 스크립트)이 들어 있어요. 직원이 실행할 때는 권한 설정대로 승인을 물어요. 원래 폴더에서 내용을
          읽어 본 뒤 사용해 주세요.
        </p>
      )}
      {other.length > 0 && (
        <details className="text-xs text-ink-soft">
          <summary className="cursor-pointer">그 밖에 뺀 설정 {other.length}개 (설명용 정보라 영향 없어요)</summary>
          <p className="mt-1 break-all font-mono">{other.join(", ")}</p>
        </details>
      )}
    </div>
  );
}

function Files({ files }: { files: SkillFile[] }) {
  return (
    <ul className="max-h-40 space-y-0.5 overflow-y-auto rounded-xl bg-[#f6f4fa] p-2 font-mono text-xs">
      {files.map((f) => (
        <li key={f.path} className="flex gap-2">
          <span className="min-w-0 flex-1 truncate" title={f.path}>
            {f.executable ? "⚙️ " : ""}
            {f.path}
          </span>
          <span className="shrink-0 text-ink-soft">{formatSize(f.size)}</span>
        </li>
      ))}
    </ul>
  );
}

/** SKILL.md as plain text: it was written by someone else, so it is never rendered as markup. */
function SkillMd({ text: raw, cut }: { text: string; cut: boolean }) {
  const { text, hidden } = revealHidden(raw);
  return (
    <div>
      {hidden > 0 && (
        <p className="mb-1 rounded-xl bg-[#ffeaea] px-3 py-1.5 text-xs text-[#b33c3c]">
          ⚠️ 눈에 안 보이는 글자 {hidden}개가 있어요(⟦U+…⟧로 표시). 사람에게는 안 보이지만 모델은 읽어요.
        </p>
      )}
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl border-2 border-line bg-white p-3 font-mono text-xs leading-relaxed">
        {text}
      </pre>
      {cut && <p className="mt-1 text-xs text-ink-soft">길어서 앞부분만 보여줘요. 나머지는 원래 폴더에서 확인해 주세요.</p>}
    </div>
  );
}

/** The review card: what the skill is, what was taken out, its files and SKILL.md, and what the owner can do. */
export function SkillReview({
  skill,
  onChanged,
  onRemoved,
  onAct,
}: {
  skill: Skill;
  onChanged: (s: Skill) => void;
  onRemoved: (id: number) => void;
  /** an action starts: the library keeps this card selected whatever the list does meanwhile */
  onAct: () => void;
}) {
  const { detail, error: loadError, loading } = useSkillDetail(skill);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  async function act(name: string, run: () => Promise<Skill | void>, done?: string) {
    onAct();
    setBusy(name);
    setError(null);
    setNote(null);
    try {
      const s = await run();
      if (s) onChanged(s);
      if (done) setNote(done);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function check() {
    onAct();
    setBusy("check");
    setError(null);
    setNote(null);
    try {
      const r = await skillApi.checkUpdate(skill.id);
      onChanged(r.skill);
      setNote(r.found ? "🆕 새 버전이 있어요. 아래에서 바뀐 곳을 보고 받아들일지 정해 주세요." : "👍 지금 버전이 최신이에요.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    onAct();
    setBusy("remove");
    setError(null);
    try {
      await skillApi.remove(skill.id);
      onRemoved(skill.id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
      setConfirmRemove(false);
    }
  }

  const st = STATUS_LABEL[skill.status];
  const update = skill.update;

  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-display text-xl">🧰 {skill.name}</h3>
          <span className={`rounded-full px-2 py-0.5 text-xs ${st.cls}`}>{st.label}</span>
        </div>
        <p className="mt-0.5 font-mono text-xs text-ink-soft">auco-skills:{skill.slug}</p>
        {skill.description && <p className="mt-2 text-sm">{skill.description}</p>}
        <p className="mt-2 break-all text-xs text-ink-soft">
          {SOURCE_LABEL[skill.source_kind]} · <span className="font-mono">{skill.source_location}</span>
          {skill.source_ref && <> · <span className="font-mono">{shortHash(skill.source_ref)}</span></>}
        </p>
      </div>

      {skill.status === "pending" && (
        <p className="rounded-xl bg-[#fff8ea] px-3 py-2 text-sm">
          👀 아직 아무 직원도 쓸 수 없어요. SKILL.md와 파일을 읽어 보고 괜찮으면 <b>사용하기</b>를 눌러 주세요.
        </p>
      )}

      <Risks keys={skill.stripped_keys} hasScripts={skill.has_scripts} />

      <div className="flex flex-wrap gap-2">
        {skill.status === "pending" && (
          <button
            className="btn btn-primary"
            disabled={!!busy || loading || !detail}
            title={!detail ? "SKILL.md를 불러온 뒤에 누를 수 있어요" : undefined}
            onClick={() => act("approve", () => skillApi.approve(skill.id, skill.content_hash))}
          >
            ✅ 검토 완료, 사용하기
          </button>
        )}
        {skill.status === "active" && (
          <button
            className="btn btn-ghost"
            disabled={!!busy}
            onClick={() => act("disable", () => skillApi.disable(skill.id), "💤 껐어요. 붙여 둔 직원도 다음 업무부터 이 스킬 없이 일해요.")}
          >
            💤 끄기
          </button>
        )}
        {skill.status === "disabled" && (
          <button className="btn btn-ghost" disabled={!!busy} onClick={() => act("enable", () => skillApi.enable(skill.id))}>
            ▶ 다시 켜기
          </button>
        )}
        <button className="btn btn-ghost" disabled={!!busy} onClick={check} title="원래 있던 곳에서 다시 받아 비교해요">
          {busy === "check" ? "확인 중…" : "🔄 새 버전 확인"}
        </button>
        {confirmRemove ? (
          <span className="ml-auto flex items-center gap-1.5">
            <span className="text-sm text-[#b33c3c]">정말 지울까요? 붙여 둔 직원에게서도 빠져요.</span>
            <button className="btn btn-danger" disabled={!!busy} onClick={remove}>지우기</button>
            <button className="btn btn-ghost" disabled={!!busy} onClick={() => setConfirmRemove(false)}>취소</button>
          </span>
        ) : (
          <button className="btn btn-ghost ml-auto" disabled={!!busy} onClick={() => setConfirmRemove(true)}>
            🗑 지우기
          </button>
        )}
      </div>
      {note && <p className="rounded-xl bg-[#eef8f1] px-3 py-2 text-sm text-[#2f7a52]">{note}</p>}
      {(error || loadError) && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{error ?? loadError}</p>}

      {update && (
        <section className="space-y-3 rounded-2xl border-2 border-[#ffd36e] bg-[#fffaf0] p-4">
          <h4 className="font-display text-lg">🆕 새 버전이 기다려요</h4>
          <p className="text-xs text-ink-soft">
            받아들이기 전까지 직원은 지금 버전을 써요.
            {update.ref && <> 새 버전: <span className="font-mono">{shortHash(update.ref)}</span></>}
          </p>
          {detail?.changes && (
            <ul className="space-y-0.5 font-mono text-xs">
              {detail.changes.added.map((p) => <li key={`a${p}`} className="text-[#2f9461]">+ {p}</li>)}
              {detail.changes.removed.map((p) => <li key={`r${p}`} className="text-[#d14b4b]">− {p}</li>)}
              {detail.changes.changed.map((p) => <li key={`c${p}`} className="text-[#2f7fc1]">~ {p}</li>)}
            </ul>
          )}
          <Risks keys={update.stripped_keys} hasScripts={update.has_scripts} />
          {detail?.update && (
            <>
              <span className="label">새 SKILL.md</span>
              <SkillMd text={detail.update.skill_md} cut={detail.update.skill_md_cut} />
              <span className="label">새 파일</span>
              <Files files={detail.update.files} />
            </>
          )}
          <div className="flex gap-2">
            <button
              className="btn btn-primary"
              disabled={!!busy || loading || !detail?.update}
              onClick={() =>
                act("accept", () => skillApi.acceptUpdate(skill.id, update.content_hash), "✅ 새 버전으로 바꿨어요.")
              }
            >
              ✅ 새 버전 받아들이기
            </button>
            <button className="btn btn-ghost" disabled={!!busy} onClick={() => act("discard", () => skillApi.discardUpdate(skill.id))}>
              버리기
            </button>
          </div>
        </section>
      )}

      {detail ? (
        <>
          <div>
            <span className="label">SKILL.md {update ? "(지금 쓰는 버전)" : ""}</span>
            <SkillMd text={detail.skill_md} cut={detail.skill_md_cut} />
          </div>
          <div>
            <span className="label">파일 {detail.files.length}개</span>
            <Files files={detail.files} />
          </div>
        </>
      ) : (
        !loadError && <p className="text-sm text-ink-soft">불러오는 중…</p>
      )}
    </div>
  );
}
