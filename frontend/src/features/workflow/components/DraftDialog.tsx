"use client";

import { useState } from "react";
import { Modal } from "@/shared/ui";
import { useWorkflowDraft } from "../hooks/useWorkflowDraft";
import { MAX_GOAL, goalProblem } from "../model/aiDraft";
import { type Picks, answersOf, answersProblem, pastes } from "../model/askFirst";
import type { AiWorkflowDraft, GivenAnswer, RecipeQuestions } from "../types";
import { QuestionList } from "./QuestionList";

/** ＋ 새 레시피: ✨ 말로 짜기 (a one-line wish → 🙋 a few questions → a draft with this office's employees, opened
 * unsaved), or an empty recipe to make by hand. */
export function DraftDialog({
  officeId,
  employees,
  onDrawn,
  onBlank,
  onClose,
}: {
  officeId: number;
  /** How many employees the office has (a draft only uses them). */
  employees: number;
  onDrawn: (d: AiWorkflowDraft, answers: GivenAnswer[], longAsked: boolean) => void;
  /** 빈 레시피로 직접 짤래요. */
  onBlank: () => void;
  onClose: () => void;
}) {
  const [goal, setGoal] = useState("");
  // the questions, and the goal they were made for (another goal asks again)
  const [asked, setAsked] = useState<(RecipeQuestions & { goal: string }) | null>(null);
  const [answering, setAnswering] = useState(false);
  const [picks, setPicks] = useState<Picks>({});
  const [long, setLong] = useState(false);
  const [doing, setDoing] = useState<"asking" | "drawing">("asking");
  const { busy, error, ask, draw, stop } = useWorkflowDraft(officeId);
  const why = goalProblem(goal, employees);
  const questions = asked?.questions ?? [];
  const notYet = answering ? answersProblem(questions, picks) : why;

  async function drawWith(answers: GivenAnswer[], longText: boolean) {
    setDoing("drawing");
    const d = await draw(goal, answers, longText);
    if (d) onDrawn(d, answers, longText);
  }

  async function next() {
    if (asked && asked.goal === goal.trim() && asked.questions.length > 0) return setAnswering(true);
    setDoing("asking");
    const got = await ask(goal);
    if (!got) return;
    setPicks({});
    setLong(false);
    setAsked({ ...got, goal: goal.trim() });
    if (got.questions.length > 0) setAnswering(true);
    else await drawWith([], false); // nothing worth asking: the goal says it all
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || notYet) return;
    if (answering) void drawWith(answersOf(questions, picks), long && pastes(questions, picks));
    else void next();
  }

  const waiting = doing === "asking" ? "🙋 물어볼 것을 고르는 중…" : "✨ 짜는 중… (1분쯤 걸려요)";

  return (
    <Modal title={answering ? "🙋 몇 가지만 알려 주세요" : "＋ 새 레시피"} onClose={onClose} width={answering ? 560 : 460} sticky={answering || busy}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        {answering ? (
          <>
            <p className="break-words text-sm text-ink-soft">“{goal.trim()}” 레시피를 잘 짜려고 물어봐요. 모르는 건 넘어가도 돼요.</p>
            {asked?.fallback && (
              <p className="rounded-2xl bg-cream px-3 py-2 text-xs text-ink-soft">
                이 일에 맞는 질문을 만들지 못해서 기본 질문을 가져왔어요.
              </p>
            )}
            <QuestionList
              questions={questions}
              picks={picks}
              long={long}
              disabled={busy}
              onPick={(kind, pick) => setPicks((p) => ({ ...p, [kind]: pick }))}
              onLong={setLong}
            />
          </>
        ) : (
          <>
            <label className="flex flex-col gap-1">
              <span className="label">어떤 일을 하고 싶어요?</span>
              <input
                className="input"
                autoFocus
                maxLength={MAX_GOAL}
                disabled={busy}
                placeholder="예: 블로그 글 주제를 받아 초안 쓰고, 검토하고, 제목 다듬기"
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
              />
              <span className="text-right text-xs text-ink-soft">
                {goal.length}/{MAX_GOAL}
              </span>
            </label>
            <p className="rounded-2xl bg-cream px-3 py-2 text-xs text-ink-soft">
              많아야 세 가지를 물어본 뒤, 지금 직원들의 이름·직무만 보고 초안을 짜요(사무실 폴더는 보지 않아요). claude
              사용량이 조금 들어요. 초안은 저장되지 않은 새 레시피로 열리니, 단계를 읽고 고친 뒤 💾 저장해 주세요.
            </p>
            {employees === 0 && <p className="text-sm text-[#c24a4a]">{why}</p>}
          </>
        )}
        <span className="sr-only" role="status">
          {busy ? waiting : ""}
        </span>
        {error && (
          <p className="text-sm text-[#d14b4b]" role="alert">
            {error}
          </p>
        )}
        {answering && notYet && <p className="text-sm text-ink-soft">{notYet}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {busy ? (
            <button type="button" className="btn btn-ghost" onClick={stop}>
              ■ 멈추기
            </button>
          ) : answering ? (
            <button type="button" className="btn btn-ghost" onClick={() => setAnswering(false)}>
              ← 뒤로
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-ghost" onClick={onBlank} title="빈 레시피에서 단계를 하나씩 넣어요">
                빈 레시피로 직접 짤래요
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={why !== null}
                title={why ?? "질문 없이 바로 초안을 짜요"}
                onClick={() => void drawWith([], false)}
              >
                묻지 말고 바로 짜기
              </button>
            </>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy || notYet !== null} title={notYet ?? undefined}>
            {busy ? waiting : answering ? "✨ 짜 주세요" : "✨ 다음"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
