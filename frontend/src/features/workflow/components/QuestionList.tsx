"use client";

import { useEffect, useRef } from "react";
import { MAX_ANSWER, type Pick, type Picks, pastes } from "../model/askFirst";
import type { AskedQuestion } from "../types";

/** 🙋 the few questions before ✨ drafts: buttons, ✏️ 직접 적기, 잘 모르겠어요. The words are claude's: text only. */
export function QuestionList({
  questions,
  picks,
  long,
  disabled,
  onPick,
  onLong,
}: {
  questions: AskedQuestion[];
  picks: Picks;
  /** 📄 what the owner pastes in is long. */
  long: boolean;
  disabled: boolean;
  onPick: (kind: string, pick: Pick) => void;
  onLong: (on: boolean) => void;
}) {
  // the window changed from the goal to the questions: the reader starts here
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => list.current?.focus(), []);

  return (
    <ol ref={list} tabIndex={-1} aria-label="질문" className="flex flex-col gap-4 outline-none">
      {questions.map((q, i) => {
        const pick = picks[q.kind];
        return (
          <li key={q.kind}>
            <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-1.5">
              <legend className="font-display break-words">
                {i + 1}. {q.ask}
              </legend>
              {q.why && <p className="break-words text-xs text-ink-soft">{q.why}</p>}
              <div className="flex flex-wrap gap-1.5">
                {q.options.map((o, n) => (
                  <Choice
                    key={`${o.value}-${o.label}`}
                    name={q.kind}
                    checked={pick?.kind === "option" && pick.index === n}
                    onChange={() => onPick(q.kind, { kind: "option", index: n })}
                  >
                    {o.label}
                    {q.suggested === n && <span className="ml-1 text-xs text-ink-soft">추천</span>}
                  </Choice>
                ))}
                <Choice
                  name={q.kind}
                  checked={pick?.kind === "own"}
                  onChange={() => onPick(q.kind, { kind: "own", text: "" })}
                >
                  ✏️ 직접 적기
                </Choice>
                <Choice name={q.kind} checked={pick?.kind === "skip"} onChange={() => onPick(q.kind, { kind: "skip" })}>
                  잘 모르겠어요
                </Choice>
              </div>
              {pick?.kind === "own" && (
                <input
                  className="input"
                  aria-label={`${q.ask} 직접 적기`}
                  maxLength={MAX_ANSWER * 2}
                  value={pick.text}
                  onChange={(e) => onPick(q.kind, { kind: "own", text: e.target.value })}
                />
              )}
              {q.kind === "source" && pastes([q], picks) && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={long} onChange={(e) => onLong(e.target.checked)} />
                  📄 1,000자가 넘는 긴 글이에요
                </label>
              )}
            </fieldset>
          </li>
        );
      })}
    </ol>
  );
}

function Choice({
  name,
  checked,
  onChange,
  children,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  children: React.ReactNode;
}) {
  return (
    <label
      className={`relative max-w-full cursor-pointer break-words rounded-full border-2 px-3 py-1 text-sm focus-within:outline-2 focus-within:outline-offset-2 ${
        checked ? "border-[#8b7bd8] bg-[#efeaff] font-bold" : "border-line bg-white hover:bg-cream"
      }`}
    >
      <input type="radio" className="sr-only" name={`ask-${name}`} checked={checked} onChange={onChange} />
      {children}
    </label>
  );
}
