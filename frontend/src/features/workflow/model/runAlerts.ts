import { blogFields } from "./exportResult";
import type { RunStatus, WorkflowNode, WorkflowRun } from "../types";

/** Runs in `list` that just stopped needing nobody: done, stopped, or waiting for the owner. `seen` holds each run's
 * last status and is brought up to date; one met for the first time only counts (it was so when the page opened). */
export function freshEnds(seen: Map<number, RunStatus>, list: WorkflowRun[]): WorkflowRun[] {
  const out: WorkflowRun[] = [];
  for (const r of list) {
    const was = seen.get(r.id);
    seen.set(r.id, r.status);
    if (was === undefined || was === r.status) continue;
    if (r.status === "waiting" || ((was === "running" || was === "waiting") && (r.status === "done" || r.status === "failed"))) out.push(r);
  }
  return out;
}

/** 📝 the 결과물 asks the owner to look at something first: its "올리기 전에 볼 것" starts with "확인하고 올려요". */
export function asksToCheck(result: string): boolean {
  const at = result.search(/^#{1,3} .*올리기 전에 볼 것.*$/m);
  if (at < 0) return false;
  const first = result
    .slice(at)
    .split("\n")
    .slice(1)
    .find((l) => l.trim());
  return !!first && first.replace(/^[\s>*_#-]+/, "").startsWith("확인하고 올려요");
}

/** The notification's words: our own and the recipe's title, never the result's (agent output). `result`: the 결과물 of
 * a done run, when it could be read. */
export function runNotice(r: WorkflowRun, result: string | null): { title: string; body: string } {
  const body = `📋 ${r.title}`;
  if (r.status === "failed") return { title: "😵 레시피가 멈췄어요", body };
  if (r.status === "waiting") return { title: "🙋 레시피가 사장님을 기다려요", body };
  if (result && asksToCheck(result)) return { title: "👀 글이 다 됐어요. 확인하고 올려 주세요", body };
  return { title: result && blogFields(result) ? "📝 글이 다 됐어요" : "🎁 결과물이 다 됐어요", body };
}

/** ⭐ whether the recipe picks by itself at every 🙋 step; null: it has none. */
export function autoPickOf(nodes: WorkflowNode[]): boolean | null {
  const asks = nodes.filter((n) => n.choose);
  return asks.length ? asks.every((n) => n.auto_pick) : null;
}
