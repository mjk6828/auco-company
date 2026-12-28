import { isJoinedShell, revealHidden } from "@/shared/text";
import type { GrantKind, Readiness, ReadinessAsk, Workflow, WorkflowDraft, WorkflowNode } from "../types";
import { draftOf } from "./graph";

/** 🔑 per step, bundles included (checked again by the backend: work/domain/grants.py). */
export const MAX_GRANTS = 1000;

/** The note when a step's employee changed and its grants went (they never pass to someone else). */
export const GRANTS_CLEARED = "🔑 담당이 바뀌어 허락을 비웠어요.";

export function grantsOf(n: Pick<WorkflowNode, "grants">): string[] {
  return n.grants ?? [];
}

export function isBundle(grant: string): boolean {
  return grant.startsWith("@");
}

/** A grant in words: a bundle's label, else the rule made readable ("💻 npm test", "🌐 example.com 읽기"). A rule
 * came from what an agent asked: hidden characters show as ⟨U+…⟩. */
export function grantLabel(grant: string, kinds: GrantKind[]): string {
  if (isBundle(grant)) return revealHidden(kinds.find((k) => k.key === grant)?.label ?? grant).text;
  const bash = /^Bash\((.+)\)$/.exec(grant);
  const site = /^WebFetch\(domain:(.+)\)$/.exec(grant);
  const words = bash ? `💻 ${bash[1]}` : site ? `🌐 ${site[1]} 읽기` : grant === "WebSearch" ? "🔎 웹 검색" : grant;
  return revealHidden(words).text;
}

/** An offer whose words hide characters (bidi, zero-width…) is never offered: what is shown may not be what runs. */
function hiddenIn(ask: ReadinessAsk): boolean {
  return [ask.offer?.grant ?? "", ask.offer?.label ?? "", ask.plain, ask.summary].some((t) => revealHidden(t).hidden);
}

/** What can be offered for an ask: not covered, something to remember, nothing hidden in it. */
function offerOf(ask: ReadinessAsk) {
  return ask.offer && !ask.covered && !hiddenIn(ask) ? ask.offer : null;
}

/** The step's grants with one more (nothing when it is there already or the step is full). */
export function addGrant(d: WorkflowDraft, nodeId: string, grant: string): WorkflowDraft {
  return {
    ...d,
    nodes: d.nodes.map((n) => {
      const now = grantsOf(n);
      return n.id !== nodeId || now.includes(grant) || now.length >= MAX_GRANTS ? n : { ...n, grants: [...now, grant] };
    }),
  };
}

/** The grant on every step that can take it (someone on it, room left, not there yet), like the approval card's
 * "모든 단계에서 늘 허용". */
export function addGrantToAll(d: WorkflowDraft, grant: string): WorkflowDraft {
  return d.nodes.filter((n) => n.employee_id !== null).reduce((next, n) => addGrant(next, n.id, grant), d);
}

export function removeGrant(d: WorkflowDraft, nodeId: string, grant: string): WorkflowDraft {
  return { ...d, nodes: d.nodes.map((n) => (n.id === nodeId ? { ...n, grants: grantsOf(n).filter((g) => g !== grant) } : n)) };
}

/** Steps that had grants before and now have another employee (their grants go: "담당이 바뀌어 허락을 비웠어요"). */
export function reassigned(before: WorkflowDraft, after: WorkflowDraft): string[] {
  const now = new Map(after.nodes.map((n) => [n.id, n]));
  return before.nodes
    .filter((b) => grantsOf(b).length > 0 && now.has(b.id) && now.get(b.id)!.employee_id !== b.employee_id)
    .map((b) => b.id);
}

/** After any change in the editor: a step whose employee changed loses its grants. `cleared`: the steps that lost some. */
export function clearMovedGrants(before: WorkflowDraft, after: WorkflowDraft): { draft: WorkflowDraft; cleared: string[] } {
  const cleared = reassigned(before, after).filter((id) => grantsOf(after.nodes.find((n) => n.id === id)!).length > 0);
  if (!cleared.length) return { draft: after, cleared };
  return { draft: { ...after, nodes: after.nodes.map((n) => (cleared.includes(n.id) ? { ...n, grants: [] } : n)) }, cleared };
}

/** ✨/💬 answers carry no grants: a step the answer kept (same id, same employee) keeps the owner's, others get none.
 * 🙋 끝나면 내가 고르기 (and its ⭐) stays too, while the answer keeps the step's ✋. */
export function keepGrants(before: WorkflowDraft, after: WorkflowDraft): WorkflowDraft {
  const old = new Map(before.nodes.map((n) => [n.id, n]));
  return {
    ...after,
    nodes: after.nodes.map((n) => {
      const was = old.get(n.id);
      const choose = !!was?.choose && n.confirm;
      return { ...n, grants: was && was.employee_id === n.employee_id ? grantsOf(was) : [], choose, auto_pick: choose && !!was?.auto_pick };
    }),
  };
}

/** One thing ＋ 허락 더하기 can add to a step. */
export interface GrantChoice {
  grant: string;
  label: string;
  /** Plain words: a bundle's `about`, or what was asked (agent input: text only). */
  about: string;
  /** Rules (a bundle) or the asked command (an offer), shown under 자세히. */
  detail: string[];
  from: "bundle" | "asked";
  /** May be given to every step at once. */
  all?: boolean;
}

/** A bundle whose every rule the step already has through its other bundles adds nothing. */
function coveredBundle(k: GrantKind, grants: string[], kinds: GrantKind[]): boolean {
  const have = new Set(kinds.filter((x) => grants.includes(x.key)).flatMap((x) => x.rules));
  return k.rules.length > 0 && k.rules.every((r) => have.has(r));
}

/** ＋ 허락 더하기 for a step: the app's bundles, then what its recent runs asked that can be remembered (not covered
 * yet). Nothing it has already; no free text anywhere. */
export function grantChoices(node: Pick<WorkflowNode, "id" | "grants">, kinds: GrantKind[], readiness: Readiness | null): GrantChoice[] {
  const have = grantsOf(node);
  const out: GrantChoice[] = kinds
    .filter((k) => !have.includes(k.key) && !coveredBundle(k, have, kinds))
    .map((k) => ({
      grant: k.key,
      label: revealHidden(k.label).text,
      about: revealHidden(k.about).text,
      detail: k.rules.map((r) => revealHidden(r).text),
      from: "bundle",
      all: k.all === true,
    }));
  const seen = new Set([...have, ...out.map((c) => c.grant)]);
  for (const ask of readiness?.steps.find((s) => s.node === node.id)?.asks ?? []) {
    const offer = offerOf(ask);
    if (!offer || seen.has(offer.grant)) continue;
    seen.add(offer.grant);
    out.push({
      grant: offer.grant,
      label: offer.label || grantLabel(offer.grant, kinds),
      about: ask.plain || ask.summary,
      detail: [ask.summary],
      from: "asked",
    });
  }
  return out;
}

// ---------- 🧪 사람이 없을 때도 돌까요? ----------

export type ReadinessState = "loading" | "ok" | "asks" | "unknown";

export interface ReadinessSummary {
  state: ReadinessState;
  /** The headline. */
  title: string;
  /** One line per step that still asks. */
  lines: string[];
}

const open = (a: ReadinessAsk) => !a.covered;

export function readinessSummary(r: Readiness | null): ReadinessSummary {
  if (!r) return { state: "loading", title: "🧪 지난 실행을 살펴보는 중…", lines: [] };
  if (r.status === "unknown" || r.runs_seen === 0)
    return { state: "unknown", title: "❔ 아직 돌려 본 적 없어요. 한 번 지켜보며 돌려 보면 어디서 묻는지 알려 드려요.", lines: [] };
  const lines = r.steps
    .filter((s) => s.asks.some(open))
    .map((s) => {
      const asks = s.asks.filter(open);
      const quiet = asks.filter((a) => a.answered === "timeout").reduce((sum, a) => sum + Math.max(1, a.times), 0);
      return `⚠️ "${s.name}" 단계에서 ${asks.length}가지를 물었어요${quiet ? `(⏰ ${quiet}번은 아무도 답하지 않았어요)` : ""}.`;
    });
  if (r.status === "asks" && lines.length)
    return { state: "asks", title: `지난 ${r.runs_seen}번 실행에서 승인을 물었어요. 사람이 없으면 거기서 멈춰요.`, lines };
  const anyAsked = r.steps.some((s) => s.asks.length > 0);
  const maybe = r.steps.some((s) => s.asks.some((a) => a.maybe));
  return {
    state: "ok",
    title: anyAsked
      ? `✅ 지난 ${r.runs_seen}번 실행에서 물었던 것은 이제 묻지 않아요.`
      : `✅ 지난 ${r.runs_seen}번 실행에서 아무것도 묻지 않았어요.`,
    lines: maybe ? ["🌐 웹 페이지는 주소에 따라 물을 수 있어요. 검색 결과에 없던 주소는 물어봐요."] : [],
  };
}

/** One ask the 🔑 늘 허용 고르기 list offers: the step, what to remember, and what was asked (text only). */
export interface OfferPick {
  node: string;
  step: string;
  grant: string;
  label: string;
  plain: string;
  summary: string;
}

/** Every remembered-able ask not covered yet (nothing hidden in it), once per step and grant. */
export function offerPicks(r: Readiness | null, kinds: GrantKind[]): OfferPick[] {
  const out: OfferPick[] = [];
  const seen = new Set<string>();
  for (const s of r?.steps ?? [])
    for (const a of s.asks) {
      const offer = offerOf(a);
      if (!offer) continue;
      const key = `${s.node}\u0000${offer.grant}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        node: s.node,
        step: s.name,
        grant: offer.grant,
        label: offer.label || grantLabel(offer.grant, kinds),
        plain: a.plain || a.summary,
        summary: a.summary,
      });
    }
  return out;
}

/** Asks still open that 🔑 늘 허용 can't take: `joined` shell commands (running them one at a time would fix it), and
 * `other` (risky commands, file edits, words with hidden characters…: they are asked each time). */
export function unrememberable(r: Readiness | null): { joined: number; other: number } {
  let joined = 0;
  let other = 0;
  for (const s of r?.steps ?? [])
    for (const a of s.asks) {
      if (!open(a) || offerOf(a)) continue;
      if (!hiddenIn(a) && a.summary.startsWith("Bash: ") && isJoinedShell(a.summary.slice("Bash: ".length))) joined++;
      else other++;
    }
  return { joined, other };
}

/** The saved recipe with the picked grants added (steps gone or full are skipped: `skipped` counts them). */
export function withPicks(w: Workflow, picks: Pick<OfferPick, "node" | "grant">[]): { draft: WorkflowDraft; skipped: number } {
  let draft = draftOf(w);
  let skipped = 0;
  for (const p of picks) {
    const next = addGrant(draft, p.node, p.grant);
    const n = next.nodes.find((x) => x.id === p.node);
    if (!n || !grantsOf(n).includes(p.grant)) skipped++;
    draft = next;
  }
  return { draft, skipped };
}
