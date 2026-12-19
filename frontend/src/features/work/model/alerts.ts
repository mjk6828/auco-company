import type { Approval } from "../types";

/** The tab title with the office's waiting approvals in front ("🙋2 · ..."), or the plain title. */
export function titleWithAsks(base: string, count: number): string {
  return count > 0 ? `🙋${count} · ${base}` : base;
}

/** Requests in `list` not seen before (pending only), in order. Marks them seen. */
export function freshAsks(seen: Set<number>, list: Approval[]): Approval[] {
  const fresh = list.filter((a) => a.status === "pending" && !seen.has(a.id));
  for (const a of fresh) seen.add(a.id);
  return fresh;
}

const MAX_BODY = 120;

/** A browser notification's words. The summary is agent input: plain text only, clipped. */
export function askNotice(a: Approval, name: string): { title: string; body: string } {
  const body = a.summary.replace(/\s+/g, " ").trim();
  return {
    title: `🙋 ${name}이(가) 허락을 기다려요`,
    body: body.length > MAX_BODY ? `${body.slice(0, MAX_BODY - 1)}…` : body,
  };
}

export type NotifyState = "on" | "off" | "denied" | "unsupported";

/** What the 🔔 button shows, from the saved choice and the browser's permission. */
export function notifyState(supported: boolean, permission: string, wanted: boolean): NotifyState {
  if (!supported) return "unsupported";
  if (permission === "denied") return "denied";
  return wanted && permission === "granted" ? "on" : "off";
}
