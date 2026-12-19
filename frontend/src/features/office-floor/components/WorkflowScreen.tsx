"use client";

import Link from "next/link";
import { theme } from "@/features/office";
import { NotifyButton, useApprovalAlerts, useApprovals } from "@/features/work";
import { WorkflowStudio } from "@/features/workflow";
import { useLessMotion } from "../hooks/useLessMotion";
import { useOfficeRoster } from "../hooks/useOfficeRoster";

/** /office/[id]/workflows: the office's 📋 recipes (workflows) on a wide screen of their own. */
export function WorkflowScreen({ officeId }: { officeId: number }) {
  const { office, employees, error, online } = useOfficeRoster(officeId);
  const [lessMotion] = useLessMotion();
  const { approvals, loaded: approvalsLoaded } = useApprovals(officeId);
  useApprovalAlerts(approvals, approvalsLoaded, (id) => employees.find((e) => e.id === id)?.name ?? "직원");

  if (error)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <p className="text-ink-soft">{error}</p>
        <Link href="/" className="btn btn-ghost">로비로</Link>
      </div>
    );
  if (!office) return <div className="flex flex-1 items-center justify-center text-ink-soft">레시피 펼치는 중… 📋</div>;

  return (
    <div className="mx-auto flex h-screen w-full max-w-[1700px] flex-col gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-center gap-3">
        <Link href={`/office/${officeId}`} className="btn btn-ghost !px-3" aria-label="사무실로">←</Link>
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-2xl" style={{ color: theme(office.theme).accent }}>
            📋 {office.name}의 레시피
          </h1>
          <p className="text-xs text-ink-soft">레시피는 정한 순서와 지시대로만 흘러요. 앞 직원의 결과는 다음 직원에게 참고 자료로 넘어가요.</p>
        </div>
        <span className="flex items-center gap-1 rounded-full bg-white px-3 py-1 text-sm shadow-sm">
          <span className={`h-2 w-2 rounded-full ${online ? "bg-[#3faf7e]" : "bg-[#d9534f]"}`} />
          {online ? "실시간" : "연결 끊김"}
        </span>
        <NotifyButton />
      </header>
      <WorkflowStudio officeId={officeId} employees={employees} lessMotion={lessMotion} approvals={approvals} />
    </div>
  );
}
