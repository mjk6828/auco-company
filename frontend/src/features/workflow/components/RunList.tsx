import { useId, useState } from "react";
import { ratingEmoji } from "../model/recipe";
import { formatOf } from "../model/exportResult";
import { statusLook } from "../model/run";
import { type Research, type RunGroup, againFrom, groupRuns, isWorking, researchLabel, runName } from "../model/runGroups";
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
  const [looked, setLooked] = useState(selected);
  const groups = groupRuns(runs, new Set(workflows.map((w) => w.id)));
  // what works, waits for the owner or was just opened unfolds, and stays so afterwards: a result must not hide itself
  const opened = selected !== looked ? groups.find((g) => g.research.some((s) => s.runs.some((r) => r.id === selected)))?.key : undefined;
  if (selected !== looked) setLooked(selected);
  if (folded.some((k) => k === opened || groups.some((g) => g.busy && g.key === k)))
    setFolded(folded.filter((k) => k !== opened && !groups.some((g) => g.busy && g.key === k)));
  return (
    <ul className="flex flex-col gap-3">
      {groups.map((g) => {
        const open = g.busy || !folded.includes(g.key);
        const count = g.research.reduce((n, s) => n + s.runs.length, 0);
        const recipe = workflows.find((w) => w.id === g.workflowId);
        return (
          <li key={g.key}>
            {g.busy ? (
              <p className="break-words py-0.5 pl-5 pr-1 font-display text-sm">{recipe?.title ?? g.title}</p>
            ) : (
              <button
                type="button"
                className="flex w-full items-start gap-1 rounded-xl px-1 py-0.5 text-left font-display text-sm hover:bg-[#fff4ea]"
                aria-expanded={open}
                onClick={() => setFolded((f) => (open ? [...f, g.key] : f.filter((k) => k !== g.key)))}
              >
                <span className="w-3 shrink-0 text-ink-soft" aria-hidden>{open ? "▾" : "▸"}</span>
                <span className="min-w-0 flex-1 break-words">{recipe?.title ?? g.title}</span>
                {!open && <span className="shrink-0 text-xs text-ink-soft">{count}개</span>}
              </button>
            )}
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
  const working = isWorking(group); // the backend refuses then
  const label = useId();
  return (
    <div className="mt-1">
      {s.picks && <p id={label} className="pl-4 text-xs text-ink-soft">{researchLabel(s, blog)}</p>}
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
          className={`ml-4 rounded-xl px-2 py-1 text-left text-xs underline-offset-2 ${working ? "cursor-default text-ink-soft" : "text-[#a8552f] hover:underline"}`}
          aria-disabled={working}
          aria-describedby={label}
          title={working ? undefined : "조사는 다시 하지 않고, 같은 조사에서 다른 것을 골라 새로 해요"}
          onClick={() => !working && onPickAgain(again.id)}
        >
          🙋 다른 {blog ? "글감으로 또 쓰기" : "후보로 또 하기"}
          {working && <span className="block">(이 레시피의 지금 실행이 끝나면 할 수 있어요)</span>}
        </button>
      )}
    </div>
  );
}
