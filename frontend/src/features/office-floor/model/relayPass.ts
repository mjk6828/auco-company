import type { Relay } from "@/features/relay";

/**
 * 🔗 Did this relay message move it to its next step? Then who passes to whom. `seen` keeps the last step seen
 * per relay. A relay first heard of now is only noted: it may have moved long before (a page opened late).
 */
export function relayPass(seen: Map<number, number>, relay: Relay): { from: number; to: number } | null {
  const before = seen.get(relay.id);
  seen.set(relay.id, relay.at);
  if (relay.status !== "running" || before === undefined || relay.at <= before) return null;
  return { from: relay.steps[relay.at - 1].employee_id, to: relay.steps[relay.at].employee_id };
}
