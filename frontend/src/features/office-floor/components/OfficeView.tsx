"use client";

import { UsageChip } from "@/features/usage";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DivisionBoard } from "@/features/divisions";
import { OfficeMemoDialog, theme } from "@/features/office";
import { Avatar, EmployeeDialog } from "@/features/staff";
import { IssueBoard, needsOwner, useIssues } from "@/features/issues";
import { SkillLibrary } from "@/features/skill";
import { NotifyButton, useApprovalAlerts, useApprovals } from "@/features/work";
import { WorkflowBoard, runIsRunning, runNeedsOwner, useRunAlerts, useRuns, useWorkflows } from "@/features/workflow";
import { useBubbles } from "../hooks/useBubbles";
import { useDivisionOf } from "../hooks/useDivisionOf";
import { useLessMotion } from "../hooks/useLessMotion";
import { useOfficeRoster } from "../hooks/useOfficeRoster";
import { firstAskByEmployee } from "../model/asking";
import { DESK_COUNT } from "../model/layout";
import { EmployeePanel } from "./EmployeePanel";
import { MorningDialog } from "./MorningDialog";
import { OfficeMap } from "./OfficeMap";
import { OfficeSwitcher } from "./OfficeSwitcher";
import { ReportDialog } from "./ReportDialog";

/** The office screen: header, floor map, roster chips, employee drawer and dialogs. */
export function OfficeView({ officeId }: { officeId: number }) {
  const [selected, setSelected] = useState<number | null>(null);
  const [dialog, setDialog] = useState<"hire" | "edit" | "morning" | "reports" | "memo" | null>(null);
  // a task picked in the 📥 보고함: the drawer opens on it
  const [focusTask, setFocusTask] = useState<number | null>(null);
  const { office, setOffice, employees, setEmployees, error, online } = useOfficeRoster(officeId, (id) =>
    setSelected((s) => (s === id ? null : s)),
  );
  const { bubbles, say } = useBubbles(officeId);
  const { approvals, loaded: approvalsLoaded, resolved } = useApprovals(officeId);
  useApprovalAlerts(approvals, approvalsLoaded, (id) => employees.find((e) => e.id === id)?.name ?? "직원");
  const [lessMotion, toggleMotion] = useLessMotion();
  const { issues, error: issuesError, changed: issueChanged } = useIssues(officeId);
  const { runs, changed: runChanged } = useRuns(officeId);
  const router = useRouter();
  useRunAlerts(runs, (id) => router.push(`/office/${officeId}/workflows?run=${id}`));
  const flows = useWorkflows(officeId);
  const [panel, setPanel] = useState<"board" | "workflows" | null>(null);
  const board = panel === "board";
  const [library, setLibrary] = useState(false);
  const [divisionBoard, setDivisionBoard] = useState(false);
  const division = useDivisionOf(office?.division_id);
  // one side panel at a time: picking an employee closes the boards and the other way round
  const pick = (id: number | null) => {
    setSelected(id);
    setFocusTask(null);
    if (id !== null) setPanel(null);
  };
  const openBoard = () => {
    setSelected(null);
    setPanel("board");
  };
  const openWorkflows = () => {
    setSelected(null);
    setPanel("workflows");
  };

  if (error)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <p className="text-ink-soft">{error}</p>
        <Link href="/" className="btn btn-ghost">로비로</Link>
      </div>
    );
  if (!office) return <div className="flex flex-1 items-center justify-center text-ink-soft">사무실 문 여는 중… 🔑</div>;

  const t = theme(office.theme);
  const current = employees.find((e) => e.id === selected) ?? null;
  const working = employees.filter((e) => e.status === "working").length;
  const asking = firstAskByEmployee(approvals, employees);
  const waitingIssues = issues.filter(needsOwner).length;
  const waitingRuns = runs.filter(runNeedsOwner).length;
  const flowingRuns = runs.filter(runIsRunning).length;
  const side = current || panel;

  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-1 flex-col gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-center gap-3">
        <Link href="/" className="btn btn-ghost !px-3" aria-label="로비로">←</Link>
        <div className="min-w-0 flex-1">
          <OfficeSwitcher office={office} accent={t.accent} />
          {office.blurb && <p className="truncate text-sm">{office.blurb}</p>}
          <p className="truncate font-mono text-xs text-ink-soft" title={office.workdir}>📁 {office.workdir}</p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="rounded-full bg-white px-3 py-1 shadow-sm">👥 {employees.length}명</span>
          <span className="rounded-full bg-white px-3 py-1 shadow-sm">⌨️ {working}명 일하는 중</span>
          {asking.size > 0 && (
            <button
              type="button"
              className="rounded-full border-2 border-[#ffd36e] bg-[#fffaf0] px-3 py-0.5 font-display shadow-sm hover:-translate-y-0.5"
              onClick={() => pick(approvals.find((a) => asking.has(a.employee_id))?.employee_id ?? null)}
              title="손 든 직원에게 가서 확인해 주세요"
            >
              🙋 승인 대기 {approvals.filter((a) => asking.has(a.employee_id)).length}
            </button>
          )}
          {/* announce new questions to screen readers */}
          <span className="sr-only" aria-live="polite">
            {asking.size > 0 ? `승인 대기 ${asking.size}명` : ""}
          </span>
          <span className="flex items-center gap-1 rounded-full bg-white px-3 py-1 shadow-sm">
            <span className={`h-2 w-2 rounded-full ${online ? "bg-[#3faf7e]" : "bg-[#d9534f]"}`} />
            {online ? "실시간" : "연결 끊김"}
          </span>
          <button
            type="button"
            className={`flex items-center gap-1 rounded-full px-3 py-1 shadow-sm ${
              lessMotion ? "bg-[#ffe7c7] ring-2 ring-[#ffcf8a]" : "bg-white hover:bg-[#fff6ec]"
            }`}
            aria-pressed={lessMotion}
            onClick={toggleMotion}
            title={lessMotion ? "켜져 있어요: 걷기·잡담 없이 말풍선만. 누르면 다시 움직여요" : "걷기·잡담 없이 말풍선만 보여줘요"}
          >
            🎬 연출 줄이기
          </button>
          <UsageChip officeId={office.id} days={1} />
          <NotifyButton />
        </div>
        <button
          className="btn btn-ghost"
          onClick={() => setDialog("memo")}
          title="아이콘·한 줄 목표와, 모든 직원이 모든 일에서 늘 지킬 규칙"
        >
          📋 일 메모{office.brief ? "" : " ＋"}
        </button>
        <button className="btn btn-ghost" onClick={() => setLibrary(true)} title="직원에게 붙일 스킬을 들여오고 검토해요">
          🧰 스킬
        </button>
        {division && (
          <button className="btn btn-ghost" onClick={() => setDivisionBoard(true)} title="여러 팀이 같이 하는 본부 이슈">
            {division.emoji} 본부
          </button>
        )}
        <button className="btn btn-ghost" onClick={openBoard} title="이슈 등록하고 팀에 맡기기">
          📌 이슈{waitingIssues > 0 && <span className="ml-1 rounded-full bg-[#ff7a59] px-1.5 text-xs text-white">확인 {waitingIssues}</span>}
        </button>
        <button className="btn btn-ghost" onClick={openWorkflows} title="레시피 목록: 바로 돌리고 예약을 확인해요">
          📋 레시피
          {flowingRuns > 0 && <span className="ml-1 rounded-full bg-[#3d8fd6] px-1.5 text-xs text-white">🏃 {flowingRuns}</span>}
          {waitingRuns > 0 && <span className="ml-1 rounded-full bg-[#ff7a59] px-1.5 text-xs text-white">확인 {waitingRuns}</span>}
        </button>
        <button className="btn btn-ghost" onClick={() => setDialog("morning")} disabled={employees.length === 0} title="쉬고 있는 직원 모두 기본 업무 시작">
          ☀️ 모두 출근
        </button>
        <button className="btn btn-primary" onClick={() => setDialog("hire")} disabled={employees.length >= DESK_COUNT}>
          🙋 직원 채용
        </button>
      </header>
      {divisionBoard && division && <DivisionBoard division={division} onClose={() => setDivisionBoard(false)} />}

      <div className={`grid flex-1 gap-4 ${side ? "lg:grid-cols-[1fr_400px]" : ""}`}>
        <div className="min-w-0 space-y-4">
          <OfficeMap
            name={office.name}
            themeKey={office.theme}
            employees={employees}
            bubbles={bubbles}
            asking={asking}
            lessMotion={lessMotion}
            issues={issues}
            waitingIssues={waitingIssues}
            onBoard={openBoard}
            workflowCount={flows.workflows.length}
            waitingRuns={waitingRuns}
            flowingRuns={flowingRuns}
            onWorkflows={openWorkflows}
            onReports={() => setDialog("reports")}
            selectedId={selected}
            onSelect={pick}
          />
          {employees.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {employees.map((e) => (
                <button
                  key={e.id}
                  onClick={() => pick(e.id)}
                  className={`flex items-center gap-2 rounded-2xl border-2 bg-white py-1 pl-1 pr-3 text-left transition hover:-translate-y-0.5 ${
                    selected === e.id ? "border-brand" : "border-line"
                  }`}
                >
                  <Avatar {...e} size={28} sad={e.status === "error"} raising={asking.has(e.id)} />
                  <span className="text-sm">
                    <span className="font-display">{e.name}</span>{" "}
                    <span className="text-ink-soft">{e.role_emoji}</span>
                  </span>
                  {asking.has(e.id) ? (
                    <span className="rounded-full bg-[#ffb020] px-1.5 text-[10px] font-bold text-white" role="img" aria-label="승인 대기">!</span>
                  ) : (
                    <span
                      className={`h-2 w-2 rounded-full ${e.status === "working" ? "animate-pulse bg-[#3d8fd6]" : e.status === "error" ? "bg-[#d9534f]" : "bg-[#b9e4c9]"}`}
                    />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
        {current && (
          <div className="h-[calc(100vh-140px)] min-h-[520px] lg:sticky lg:top-4">
            <EmployeePanel
              key={`${current.id}:${focusTask ?? ""}`}
              focusTaskId={focusTask}
              employee={current}
              workdir={office.workdir}
              approvals={approvals.filter((a) => a.employee_id === current.id)}
              onDecided={resolved}
              onClose={() => pick(null)}
              onEdit={() => setDialog("edit")}
            />
          </div>
        )}
        {panel === "workflows" && !current && (
          <div className="h-[calc(100vh-140px)] min-h-[520px] lg:sticky lg:top-4">
            <WorkflowBoard
              officeId={officeId}
              employees={employees}
              workflows={flows.workflows}
              loaded={flows.loaded}
              error={flows.error}
              runs={runs}
              screen={`/office/${officeId}/workflows`}
              onRunChanged={runChanged}
              onWorkflowSaved={flows.saved}
              onClose={() => setPanel(null)}
            />
          </div>
        )}
        {board && !current && (
          <div className="h-[calc(100vh-140px)] min-h-[520px] lg:sticky lg:top-4">
            <IssueBoard
              officeId={officeId}
              employees={employees}
              issues={issues}
              error={issuesError}
              onChanged={issueChanged}
              onClose={() => setPanel(null)}
            />
          </div>
        )}
      </div>

      {library && <SkillLibrary onClose={() => setLibrary(false)} />}
      {dialog === "hire" && (
        <EmployeeDialog
          officeId={officeId}
          onClose={() => setDialog(null)}
          onSaved={(e) => {
            setEmployees((es) => (es.some((x) => x.id === e.id) ? es : [...es, e]));
            setDialog(null);
            pick(e.id);
            say(e.id, { text: "👋 안녕하세요! 잘 부탁드려요", tone: "done" }, 5000);
          }}
        />
      )}
      {dialog === "memo" && (
        <OfficeMemoDialog
          office={office}
          onClose={() => setDialog(null)}
          onSaved={(o) => {
            setOffice(o);
            setDialog(null);
          }}
        />
      )}
      {dialog === "morning" && (
        <MorningDialog
          officeId={officeId}
          employees={employees}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "reports" && (
        <ReportDialog
          officeId={officeId}
          employees={employees}
          onClose={() => setDialog(null)}
          onOpenTask={(employeeId, taskId) => {
            setDialog(null);
            pick(employeeId);
            setFocusTask(taskId);
          }}
        />
      )}
      {dialog === "edit" && current && (
        <EmployeeDialog
          officeId={officeId}
          employee={current}
          onClose={() => setDialog(null)}
          onSaved={(e) => {
            setEmployees((es) => es.map((x) => (x.id === e.id ? e : x)));
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}
