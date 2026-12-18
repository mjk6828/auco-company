import type { Approval } from "@/features/work";

/**
 * Who has a question for the owner: each employee's oldest open request, by employee id, in roster order.
 * Requests of people no longer in the roster are left out.
 */
export function firstAskByEmployee(approvals: Approval[], employees: { id: number }[]): Map<number, Approval> {
  const oldest = new Map<number, Approval>();
  for (const a of approvals) {
    const seen = oldest.get(a.employee_id);
    if (!seen || a.id < seen.id) oldest.set(a.employee_id, a);
  }
  const byRoster = new Map<number, Approval>();
  for (const e of employees) {
    const a = oldest.get(e.id);
    if (a) byRoster.set(e.id, a);
  }
  return byRoster;
}
