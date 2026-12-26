import { useState } from "react";
import { ratingEmoji } from "../model/recipe";
import { formatOf } from "../model/exportResult";
import { statusLook } from "../model/run";
import { type Research, type RunGroup, againFrom, groupRuns, researchLabel, runName } from "../model/runGroups";
import type { Workflow, WorkflowRun } from "../types";

/** 최근 실행: recipe → 🔎 research → its runs by what was picked. A recipe folds unless something in it works or waits
 * for the owner. */
export function RunList({
  runs,
  workflows,
  selected,
  onOpen,
  onPickAgain,
}: {
  runs: WorkflowRun[];
  workflows: Workflow[];
  selected: number | null;
  onOpen: (runId: number) => void;
  /** 🙋 opens this run with its candidates to pick again. */
  onPickAgain: (runId: number) => void;
}) {
  const [folded, setFolded] = useState<string[]>([]);
  return (
    <ul className="flex flex-col gap-3">
      {groupRuns(runs).map((g) => {
        const open = g.busy || !folded.includes(g.key);
        const count = g.research.reduce((n, s) => n + s.runs.length, 0);
        const recipe = workflows.find((w) => w.id === g.workflowId);
        return (
          <li key={g.key}>
            <button
              type="button"
              className="flex w-full items-start gap-1 rounded-xl px-1 py-0.5 text-left font-display text-sm enabled:hover:bg-[#fff4ea]"
              aria-expanded={open}
              disabled={g.busy}
              title={g.busy ? "하는 중이거나 기다리는 실행이 있어서 펼쳐 두었어요" : undefined}
              onClick={() => setFolded((f) => (open ? [...f, g.key] : f.filter((k) => k !== g.key)))}
            >
              <span className="w-3 shrink-0 text-ink-soft" aria-hidden>{open ? "▾" : "▸"}</span>
              <span className="min-w-0 flex-1 break-words">{recipe?.title ?? g.title}</span>
              {!open && <span className="shrink-0 text-xs text-ink-soft">{count}개</span>}
            </button>
            {open &&
              g.research.map((s) => (
                <ResearchRuns
                  key={s.id}
                  research={s}
                  group={g}
                  blog={formatOf(recipe?.result_format) === "blog"}
                  selected={selected}
                  onOpen={onOpen}
                  onPickAgain={onPickAgain}
                />
              ))}
          </li>
        );
      })}
    </ul>
  );
}

function ResearchRuns({
  research: s,
  group,
  blog,
  selected,
  onOpen,
  onPickAgain,
}: {
  research: Research;
  group: RunGroup;
  blog: boolean;
  selected: number | null;
  onOpen: (runId: number) => void;
  onPickAgain: (runId: number) => void;
}) {
  const again = againFrom(s);
  const working = group.research.some((x) => x.runs.some((r) => r.status === "running")); // the backend refuses then
  return (
    <div className="mt-1">
      {s.picks && <p className="pl-4 text-xs text-ink-soft">{researchLabel(s, blog)}</p>}
      <ul className={`mt-0.5 flex flex-col gap-0.5 ${s.picks ? "ml-4 border-l-2 border-line pl-1" : "ml-3"}`}>
        {s.runs.map((r) => {
          const look = statusLook(r);
          return (
            <li key={r.id}>
              <button
                type="button"
                aria-current={selected === r.id ? "true" : undefined}
                className={`w-full rounded-xl px-2 py-1.5 text-left text-sm hover:bg-[#fff4ea] ${selected === r.id ? "bg-[#ffeee3] font-display" : ""}`}
                title={runName(r, s, blog)}
                onClick={() => onOpen(r.id)}
              >
                <span className="line-clamp-2 break-words">{runName(r, s, blog)}</span>
                <span className={`mt-0.5 inline-block rounded-full px-2 text-[11px] ${look.cls}`}>{look.label}</span>
                <span className="ml-1 text-[11px] text-ink-soft">
                  #{r.id}
                  {r.schedule_id !== null && " ⏰"}
                  {r.rating && ` ${ratingEmoji(r.rating)}`}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {again && (
        <button
          type="button"
          className="ml-4 rounded-xl px-2 py-1 text-left text-xs text-[#a8552f] underline-offset-2 enabled:hover:underline disabled:opacity-50"
          disabled={working}
          title={working ? "지금 하는 실행이 끝나면 할 수 있어요" : "조사는 다시 하지 않고, 같은 조사에서 다른 것을 골라 새로 해요"}
          onClick={() => onPickAgain(again.id)}
        >
          🙋 다른 {blog ? "글감으로 또 쓰기" : "후보로 또 하기"}
        </button>
      )}
    </div>
  );
}
