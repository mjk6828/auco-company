import type { Approval, Task } from "../types";

/**
 * 🔑 "허용하고, 이 단계에서는 늘 …" on a recipe step's approval card: what it would remember there.
 *
 * The backend says it (`approval.step`). Until a backend has that field, a mirror works it out from the task and the
 * rule: keep it here, so dropping the mirror is one function.
 */
export type StepRemember =
  | { kind: "bundle"; grant: string; label: string; step: string }
  | { kind: "rule"; grant: string; step: string }
  /** A command nothing can remember (joined with &&, a pipe…): the card says to run them one at a time. */
  | { kind: "joined" };

/** Mirror of backend work/domain/grants.py: the app's bundles, smallest first, and the commands each lets through. */
const BUNDLES: { key: string; label: string; exact: string[]; prefixes: string[] }[] = [
  {
    key: "@git-look",
    label: "👀 git 살펴보기",
    exact: ["git status", "git branch --show-current"],
    prefixes: ["git status", "git diff", "git log", "git show"],
  },
  {
    key: "@git-save",
    label: "📝 git 새 브랜치에 기록",
    exact: ["git status", "git branch --show-current"],
    prefixes: ["git status", "git diff", "git log", "git show", "git switch -c", "git checkout -b", "git add", "git commit -m"],
  },
  { key: "@mkdir", label: "📁 폴더 만들기", exact: [], prefixes: ["mkdir"] },
];

/** The smallest bundle a command fits (by its first words only), if any. Only called with a command the server
 * already found safe to remember exactly (no joining, nothing risky). */
export function bundleOf(command: string): { key: string; label: string } | null {
  const c = command.trim();
  const b = BUNDLES.find((x) => x.exact.includes(c) || x.prefixes.some((p) => c === p || c.startsWith(`${p} `)));
  return b ? { key: b.key, label: b.label } : null;
}

/** The step's name for the button: "'3. 토리' 단계" or "이 단계". */
function stepWords(name: string): string {
  return name.trim() ? `이 레시피의 '${name.trim()}' 단계` : "이 단계";
}

/** Mirror of backend approval.py `_SHELL_PLUMBING`: joining, pipes, substitution, redirects. */
const PLUMBING = /;|&&|\|\||\||`|\$\(|\$\{|>|</;

/** Nothing to remember: say why only when the command is joined (a risky one just stays one-time, as now). */
function nothing(a: Pick<Approval, "tool" | "detail">): StepRemember | null {
  return a.tool === "Bash" && PLUMBING.test(a.detail) ? { kind: "joined" } : null;
}

/** null: not a recipe step's request, or nothing to say about it (a tool the step can't remember, like 파일 쓰기, or a
 * risky command that is only ever allowed once). */
export function stepRemember(
  a: Pick<Approval, "tool" | "rule" | "detail" | "step">,
  task?: Pick<Task, "kind" | "node_id"> | null,
): StepRemember | null {
  if (a.step !== undefined) {
    if (a.step === null) return null;
    const step = stepWords(a.step.name);
    const offer = a.step.offer;
    if (!offer) return nothing(a);
    if (offer.grant.startsWith("@"))
      return { kind: "bundle", grant: offer.grant, label: offer.label || bundleLabel(offer.grant), step };
    return { kind: "rule", grant: offer.grant, step };
  }
  // ---- mirror (older backend): a recipe task is a `workflow` task with its node
  if (!task || task.kind !== "workflow" || !task.node_id) return null;
  const step = "이 단계";
  if (!a.rule) return nothing(a);
  const bash = /^Bash\((.+)\)$/.exec(a.rule);
  const bundle = bash ? bundleOf(bash[1]) : null;
  if (bundle) return { kind: "bundle", grant: bundle.key, label: bundle.label, step };
  return { kind: "rule", grant: a.rule, step };
}

function bundleLabel(key: string): string {
  return BUNDLES.find((b) => b.key === key)?.label ?? key;
}

/** The button's words. */
export function stepButtonText(r: Exclude<StepRemember, { kind: "joined" }>): string {
  return r.kind === "bundle" ? `✅ 허용하고, ${r.step}에서는 늘 ${r.label}` : `✅ 허용하고, ${r.step}에서는 이 명령 늘 허용`;
}

export const JOINED_NOTE = "명령을 이어 붙여서 기억할 수 없어요. 하나씩 실행하게 지시를 고치면 기억할 수 있어요.";
