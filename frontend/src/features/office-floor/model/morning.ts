import type { Employee } from "@/features/staff";

/**
 * Preview for "☀️ 모두 출근" before asking the backend. The backend makes the real decision
 * (it also knows about queued tasks), so this is only a best guess for the confirm dialog.
 */
export function previewMorning(employees: Employee[]) {
  const ready: Employee[] = [];
  const waiting: { employee: Employee; reason: string }[] = [];
  for (const e of employees) {
    if (!e.routine.trim()) waiting.push({ employee: e, reason: "기본 업무가 없어요" });
    else if (e.status === "working") waiting.push({ employee: e, reason: "일하는 중이에요" });
    else ready.push(e);
  }
  return { ready, waiting };
}
