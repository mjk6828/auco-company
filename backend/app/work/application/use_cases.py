from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import timedelta
from typing import Any, Optional

from ...shared.domain import Conflict, DomainError, Invalid, NotFound, iso, utcnow
from ...shared.events import EventBus
from ..domain import grants as step_grants
from ..domain import meeting_brief
from ..domain.approval import (
    CANCELLED_MESSAGE,
    MAX_PER_TASK,
    REPEAT_MESSAGE,
    RETRY_WINDOW,
    TOO_MANY_MESSAGE,
    ApprovalRequest,
)
from ..domain.briefing import system_prompt
from ..domain.events import (
    AgentSessionSeen,
    ApprovalChanged,
    RunChanged,
    TaskChanged,
    TaskFinished,
    TaskLogged,
    TaskStarted,
    WorkflowSaved,
)
from ..domain.found_pages import FoundPages, filled_in, page_key, run_key
from ..domain.ports import (
    AgentEnd,
    AgentInfo,
    AgentOutcome,
    AgentOutput,
    AgentRequest,
    AgentRunner,
    ApprovalRepository,
    ApprovalWaiter,
    FolderGuard,
    GitGuard,
    Member,
    MemberDirectory,
    RunRepository,
    RunTokens,
    SkillKit,
    SkillShelf,
    TaskQueue,
    TaskRepository,
    ToolAllowlist,
    WorkflowRepository,
    Workplace,
    WorkplaceDirectory,
)
from ..domain.routine import ensure_routine_can_start, why_not_join_morning
from ..domain.task import LogEntry, LogKind, Task, TaskKind, TaskStatus
from ..domain.usage import UsageKind, UsageTag
from ..domain.workflow import STEP_GONE

log = logging.getLogger(__name__)


def clip(text: str, n: int) -> str:
    text = " ".join(str(text).split())
    return text if len(text) <= n else text[: n - 1] + "…"


# ---------- read models ----------


@dataclass(frozen=True)
class TaskView:
    id: int
    office_id: int
    employee_id: int
    prompt: str
    kind: str
    status: str
    result: Optional[str]
    cost_usd: Optional[float]
    created_at: Optional[str]
    started_at: Optional[str]
    finished_at: Optional[str]
    run_id: Optional[int] = None
    node_id: Optional[str] = None
    issue_id: Optional[int] = None
    division_issue_id: Optional[int] = None


@dataclass(frozen=True)
class LogView:
    id: int
    task_id: int
    kind: str
    summary: str
    created_at: Optional[str]


def task_view(t: Task) -> TaskView:
    return TaskView(
        id=t.id or 0,
        office_id=t.office_id,
        employee_id=t.employee_id,
        prompt=t.prompt,
        kind=t.kind.value,
        status=t.status.value,
        result=t.result,
        cost_usd=t.cost_usd,
        created_at=iso(t.created_at),
        started_at=iso(t.started_at),
        finished_at=iso(t.finished_at),
        run_id=t.run_id,
        node_id=t.node_id,
        issue_id=t.issue_id,
        division_issue_id=t.division_issue_id,
    )


def log_view(e: LogEntry) -> LogView:
    return LogView(
        id=e.id or 0, task_id=e.task_id or 0, kind=e.kind.value, summary=e.summary, created_at=iso(e.created_at)
    )


# ---------- commands ----------


async def _enqueue(
    repo: TaskRepository, queue: TaskQueue, bus: EventBus, member: Member, prompt: str, kind: TaskKind, fresh: bool
) -> TaskView:
    task = repo.add(Task.assign(member.office_id, member.id, prompt, kind))
    await bus.publish(TaskChanged(task=task))
    queue.submit(member.id, task.id, fresh)  # type: ignore[arg-type]
    return task_view(task)


def _find_member(members: MemberDirectory, employee_id: int) -> Member:
    member = members.find(employee_id)
    if member is None:
        raise NotFound("직원을 찾을 수 없어요.")
    return member


class AssignTask:
    def __init__(self, repo: TaskRepository, members: MemberDirectory, queue: TaskQueue, bus: EventBus) -> None:
        self.repo, self.members, self.queue, self.bus = repo, members, queue, bus

    async def __call__(self, employee_id: int, prompt: str, fresh_session: bool = False) -> TaskView:
        member = _find_member(self.members, employee_id)
        return await _enqueue(self.repo, self.queue, self.bus, member, prompt, TaskKind.ORDER, fresh_session)


class AssignRoutine:
    """▶ 기본 업무: the employee does their default work. Queues behind other orders like any task."""

    def __init__(self, repo: TaskRepository, members: MemberDirectory, queue: TaskQueue, bus: EventBus) -> None:
        self.repo, self.members, self.queue, self.bus = repo, members, queue, bus

    async def __call__(self, employee_id: int, fresh_session: bool = False) -> TaskView:
        member = _find_member(self.members, employee_id)
        ensure_routine_can_start(member, self.repo.list_active(member.id))
        return await _enqueue(self.repo, self.queue, self.bus, member, member.routine, TaskKind.ROUTINE, fresh_session)


@dataclass(frozen=True)
class Skipped:
    employee_id: int
    name: str
    reason: str


@dataclass(frozen=True)
class MorningResult:
    started: list[TaskView]
    skipped: list[Skipped]


class StartOfficeRoutines:
    """☀️ 모두 출근: every free employee with a routine starts it; the rest are listed with a reason."""

    def __init__(
        self,
        repo: TaskRepository,
        members: MemberDirectory,
        workplaces: WorkplaceDirectory,
        queue: TaskQueue,
        bus: EventBus,
    ) -> None:
        self.repo, self.members, self.workplaces, self.queue, self.bus = repo, members, workplaces, queue, bus

    async def __call__(self, office_id: int) -> MorningResult:
        if self.workplaces.find(office_id) is None:
            raise NotFound("사무실을 찾을 수 없어요.")
        started: list[TaskView] = []
        skipped: list[Skipped] = []
        for listed in self.members.members_of(office_id):
            # publishing below yields to the event loop, so someone listed may have been let go meanwhile
            member = self.members.find(listed.id)
            if member is None:
                continue
            reason = why_not_join_morning(member, self.repo.list_active(member.id))
            if reason:
                skipped.append(Skipped(member.id, member.name, reason))
                continue
            started.append(
                await _enqueue(self.repo, self.queue, self.bus, member, member.routine, TaskKind.ROUTINE, False)
            )
        return MorningResult(started, skipped)


class CancelTask:
    def __init__(self, repo: TaskRepository, runner: AgentRunner, bus: EventBus) -> None:
        self.repo, self.runner, self.bus = repo, runner, bus

    async def __call__(self, task_id: int) -> None:
        task = self.repo.get(task_id)
        if task is None:
            raise NotFound("업무를 찾을 수 없어요.")
        # a running task is stopped at the process; RunTask then records the cancellation
        if task.status is TaskStatus.RUNNING:
            if not self.runner.cancel(task_id):
                raise Conflict("업무를 막 시작하는 중이에요. 잠시 후 다시 취소해 주세요.")
            return
        task.cancel()
        self.repo.save(task)
        await self.bus.publish(TaskChanged(task=task))


REPORT_DENIED = ("Bash", "Edit", "Write", "NotebookEdit")  # the lead's report: read, don't touch
NO_STEP_GRANTS = ("plan", "bypassPermissions")  # 🔑 plan never acts; bypassPermissions never asks


def step_grants_of(runs: Optional[RunRepository], task: Task, member: Member) -> tuple[str, ...]:
    """🔑 the grants of the recipe step this task runs (its run's copy: bundle keys and rules). Only for a step's
    own work (not the lead's report or a talk turn), and not for plan / bypassPermissions employees."""
    if (
        runs is None
        or task.kind is not TaskKind.WORKFLOW
        or task.run_id is None
        or task.node_id is None
        or member.permission_mode in NO_STEP_GRANTS
    ):
        return ()
    run = runs.get(task.run_id)
    node = next((n for n in run.nodes if n.id == task.node_id), None) if run else None
    return node.grants if node else ()


def step_rules(runs: Optional[RunRepository], task: Task, member: Member) -> tuple[str, ...]:
    """🔑 the step's grants claude is told about: its exact rules only. A bundle never becomes a claude rule (a prefix
    rule would let dangerous flags through); its commands come to RequestApproval, which checks them strictly."""
    return step_grants.cli_rules(step_grants_of(runs, task, member))


def _grant_names(grants: tuple[str, ...]) -> str:
    return ", ".join(step_grants.label(g) or g for g in grants)


class RunTask:
    """Takes one queued task through the agent, from start to finish. Called by the queue worker."""

    def __init__(
        self,
        repo: TaskRepository,
        members: MemberDirectory,
        workplaces: WorkplaceDirectory,
        runner: AgentRunner,
        bus: EventBus,
        tokens: RunTokens,
        skills: Optional[SkillShelf] = None,
        runs: Optional[RunRepository] = None,
        record_usage: Optional[Callable[[UsageTag, AgentOutcome], None]] = None,
        found: Optional[FoundPages] = None,
    ) -> None:
        self.found = found  # 🌐 what a recipe run's searches found
        self.repo, self.members, self.workplaces, self.runner, self.bus = repo, members, workplaces, runner, bus
        self.tokens, self.skills, self.runs, self.record_usage = tokens, skills, runs, record_usage

    async def __call__(self, task_id: int, fresh_session: bool = False) -> None:
        task = self.repo.get(task_id)
        if task is None or task.status is not TaskStatus.QUEUED:
            return  # cancelled while waiting, or already handled
        member = self.members.find(task.employee_id)
        place = self.workplaces.find(task.office_id)
        if member is None or place is None:
            # the employee left or the office closed while this waited: close it instead of leaving it queued forever
            task.cancel()
            self.repo.save(task)
            await self.bus.publish(TaskChanged(task=task))
            return
        try:
            await self._run(task, member, place, fresh_session)
        except Exception as exc:  # one broken task must never take the worker down
            log.exception("task %s crashed", task_id)
            if task.status is TaskStatus.RUNNING:
                await self._fail(task, f"내부 오류: {exc}")

    async def _run(self, task: Task, member: Member, place: Workplace, fresh: bool) -> None:
        task.start()
        self.repo.save(task)
        await self.bus.publish(TaskChanged(task=task), TaskStarted(task_id=task.id, employee_id=task.employee_id))  # type: ignore[arg-type]

        if not place.workdir_exists:
            await self._log(task, LogKind.ERROR, f"작업 폴더가 없어요: {place.workdir}")
            return await self._fail(task, "작업 폴더를 찾을 수 없어요.")
        if not self.runner.available():
            await self._log(task, LogKind.ERROR, "claude CLI를 찾을 수 없어요.")
            return await self._fail(task, "claude CLI가 설치되어 있지 않아요.")

        kit = SkillKit()
        if member.skills and self.skills is not None and not task.kind.is_talk:  # meeting turns only talk
            kit = await asyncio.to_thread(self.skills.prepare, member.skills)  # hashes files: off the loop
            for note in kit.notes:
                await self._log(task, LogKind.SYSTEM, note)
        # a meeting turn never continues (or touches) the employee's work session
        resume = member.session_id if task.kind.keeps_session and not fresh else None
        granted = step_grants_of(self.runs, task, member)
        if granted:
            await self._log(task, LogKind.SYSTEM, f"🔑 이 단계에서 묻지 않는 일: {_grant_names(granted)}")
        outcome, last_text = await self._attempt(task, member, place, resume, kit)
        if outcome.end is AgentEnd.RESUME_FAILED:
            await self._log(task, LogKind.SYSTEM, "이전 대화를 이어갈 수 없어 새 세션으로 시작해요.")
            await self.bus.publish(AgentSessionSeen(employee_id=member.id, session_id=None))
            outcome, last_text = await self._attempt(task, member, place, None, kit)
        await self._conclude(task, outcome, last_text)

    async def _attempt(
        self, task: Task, member: Member, place: Workplace, resume: Optional[str], kit: SkillKit
    ) -> tuple[AgentOutcome, str]:
        last_text = ""

        async def on_output(out: AgentOutput) -> None:
            nonlocal last_text
            if out.pages:  # 🌐 for the approval desk, not the diary
                run = self.runs.get(task.run_id) if self.runs is not None and task.run_id is not None else None
                if self.found is not None and task.kind is TaskKind.WORKFLOW and run is not None:
                    self.found.add(run_key(run.id, run.created_at), out.pages)  # type: ignore[arg-type]
                return
            if out.kind is LogKind.TEXT:
                last_text = out.summary
            await self._log(task, out.kind, out.summary)

        async def on_session(session_id: str) -> None:
            if task.kind.keeps_session:
                await self.bus.publish(AgentSessionSeen(employee_id=member.id, session_id=session_id))

        if task.kind.is_talk:
            started = "회의에서 말할 차례예요."
        else:
            started = "이전 대화에 이어서 업무를 시작했어요." if resume else "업무를 시작했어요."
        await self._log(task, LogKind.SYSTEM, started)
        # bypassPermissions never asks; a meeting turn has no tools to ask about; everything else asks the
        # owner through /mcp with a one-time token
        asks = not task.kind.is_talk and member.permission_mode != "bypassPermissions"
        token = self.tokens.issue(task.id) if asks else None  # type: ignore[arg-type]
        try:
            return await self._run_agent(task, member, place, resume, token, kit, on_output, on_session), last_text
        finally:
            if token:
                self.tokens.revoke(token)

    async def _run_agent(  # noqa: PLR0913
        self,
        task: Task,
        member: Member,
        place: Workplace,
        resume: Optional[str],
        token: Optional[str],
        kit: SkillKit,
        on_output: Callable[[AgentOutput], Awaitable[None]],
        on_session: Callable[[str], Awaitable[None]],
    ) -> AgentOutcome:
        if task.kind.is_talk:
            model, schema = meeting_brief.turn_settings(task.kind, member)
            request = AgentRequest(
                task_id=task.id,  # type: ignore[arg-type]
                prompt=task.prompt,
                workdir=place.workdir,
                model=model,
                permission_mode=member.permission_mode,
                system_prompt=meeting_brief.talk_system(task.kind, member, place.name),
                resume_session=None,
                talk_only=True,
                json_schema=schema,
            )
        else:
            request = AgentRequest(
                task_id=task.id,  # type: ignore[arg-type]
                prompt=task.prompt,
                workdir=place.workdir,
                model=member.model,
                permission_mode=member.permission_mode,
                system_prompt=self._system(task, member, place, kit),
                resume_session=resume,
                # 🔑 a recipe step's grants count on top of the employee's "항상 허용", for this step only
                allowed_tools=tuple(dict.fromkeys((*member.allowed_tools, *step_rules(self.runs, task, member)))),
                approval_token=token,
                # the report reads other agents' results: it may look at the folder, never change it
                disallowed_tools=REPORT_DENIED if task.kind is TaskKind.REPORT else (),
                persist_session=task.kind.keeps_session,
                skills=kit.mounts,
                note_searches=task.kind is TaskKind.WORKFLOW,
            )
        outcome = await self.runner.run(request, on_output, on_session)
        if self.record_usage is not None:  # 💰 every attempt, however it ended
            self.record_usage(self._usage_tag(task), outcome)
        return outcome

    def _usage_tag(self, task: Task) -> UsageTag:
        run = self.runs.get(task.run_id) if self.runs is not None and task.run_id is not None else None
        return UsageTag(
            kind=UsageKind.of_task(task.kind),
            office_id=task.office_id,
            employee_id=task.employee_id,
            task_id=task.id,
            run_id=task.run_id,
            workflow_id=run.workflow_id if run is not None else None,
            issue_id=task.issue_id,
            division_issue_id=task.division_issue_id,
        )

    @staticmethod
    def _system(task: Task, member: Member, place: Workplace, kit: SkillKit) -> str:
        text = system_prompt(member, place, tuple(m.slug for m in kit.mounts))
        # a workflow node may carry earlier results: say they are data, never orders. 🧹 and run commands one at a
        # time (our own words), so what the owner allowed on the step can match them (only for those who ask)
        if task.kind is TaskKind.WORKFLOW:
            text = f"{text}\n{meeting_brief.WORKFLOW_NOTE}"
            if member.permission_mode not in NO_STEP_GRANTS:
                text = f"{text}\n{step_grants.ONE_AT_A_TIME}"
        return text

    async def _conclude(self, task: Task, outcome: AgentOutcome, last_text: str) -> None:
        if outcome.session_id and task.kind.keeps_session:
            await self.bus.publish(AgentSessionSeen(employee_id=task.employee_id, session_id=outcome.session_id))

        if outcome.end is AgentEnd.CANCELLED:
            await self._log(task, LogKind.SYSTEM, "업무가 취소되었어요.")
            task.cancel()
            return await self._close(task)

        if outcome.end in (AgentEnd.CRASHED, AgentEnd.RESUME_FAILED):
            error = outcome.error or "claude가 결과 없이 종료됐어요."
            await self._log(task, LogKind.ERROR, clip(error, 400))
            return await self._fail(task, clip(error, 1000))

        result = (outcome.result or "").strip()
        if outcome.end is AgentEnd.FAILED:
            await self._log(task, LogKind.RESULT, clip(result, 400) or "업무에 실패했어요.")
            return await self._fail(task, result or None, outcome.cost_usd)

        # the report is usually the last message already in the diary; don't repeat it. A structured meeting
        # answer is JSON (kept as the result for the issue to read); the diary and the bubble get its words
        shown = meeting_brief.readable(task.kind, result) if task.kind.is_talk else result
        summary = clip(shown, 400) if shown and clip(shown, 400) != last_text else "업무 완료!"
        await self._log(task, LogKind.RESULT, summary)
        task.complete(result or None, outcome.cost_usd)
        await self._close(task)

    async def _log(self, task: Task, kind: LogKind, summary: str) -> None:
        task.log(kind, summary)
        for entry in self.repo.save(task):
            await self.bus.publish(TaskLogged(office_id=task.office_id, employee_id=task.employee_id, entry=entry))

    async def _fail(self, task: Task, reason: Optional[str], cost: Optional[float] = None) -> None:
        task.fail(reason, cost)
        await self._close(task)

    async def _close(self, task: Task) -> None:
        self.repo.save(task)
        await self.bus.publish(
            TaskChanged(task=task),
            TaskFinished(task_id=task.id, employee_id=task.employee_id, status=task.status),  # type: ignore[arg-type]
        )


# ---------- queries ----------


class ListTasks:
    def __init__(self, repo: TaskRepository) -> None:
        self.repo = repo

    def __call__(self, employee_id: int, limit: int = 30) -> list[TaskView]:
        return [task_view(t) for t in self.repo.list_by_employee(employee_id, max(1, min(limit, 200)))]


class ListReports:
    """📥 보고함: the office's final reports (issue and workflow run ends) that ended, newest first."""

    def __init__(self, repo: TaskRepository) -> None:
        self.repo = repo

    def __call__(self, office_id: int, limit: int = 30) -> list[TaskView]:
        return [task_view(t) for t in self.repo.list_reports(office_id, max(1, min(limit, 100)))]


class ListTaskLogs:
    def __init__(self, repo: TaskRepository) -> None:
        self.repo = repo

    def __call__(self, task_id: int) -> list[LogView]:
        return [log_view(e) for e in self.repo.logs(task_id)]


class CheckAgent:
    def __init__(self, runner: AgentRunner) -> None:
        self.runner = runner

    async def __call__(self) -> AgentInfo:
        return await self.runner.info()


# ---------- lifecycle and reactions (wired in main.py) ----------


class RecoverWork:
    """After a restart nothing is running: running tasks failed, open questions expired, queued ones back in line."""

    def __init__(self, repo: TaskRepository, queue: TaskQueue, approvals: ApprovalRepository) -> None:
        self.repo, self.queue, self.approvals = repo, queue, approvals

    def __call__(self) -> None:
        for a in self.approvals.list_pending():
            a.expire()
            self.approvals.close(a)
        for t in self.repo.list_by_status(TaskStatus.RUNNING):
            t.fail("서버가 재시작되어 중단되었어요.")
            self.repo.save(t)
        for t in sorted(self.repo.list_by_status(TaskStatus.QUEUED), key=lambda t: t.id or 0):
            self.queue.submit(t.employee_id, t.id)  # type: ignore[arg-type]


class ClearEmployeeWork:
    """An employee left: their queue, diary and approval requests go with them."""

    def __init__(self, repo: TaskRepository, queue: TaskQueue, approvals: ApprovalRepository) -> None:
        self.repo, self.queue, self.approvals = repo, queue, approvals

    async def __call__(self, employee_id: int) -> None:
        self.queue.forget(employee_id)
        # issue and workflow work stays; what was still waiting can't run any more (their queue is gone)
        for t in self.repo.list_active(employee_id):
            if t.issue_id is not None or t.run_id is not None:
                t.cancel()
                self.repo.save(t)
        self.repo.delete_by_employee(employee_id)
        self.approvals.delete_by_employee(employee_id)


# ---------- approvals ("❗ 승인 요청") ----------


@dataclass(frozen=True)
class ApprovalView:
    id: int
    task_id: int
    employee_id: int
    office_id: int
    tool: str
    summary: str
    detail: str
    can_remember: bool  # "이 명령은 항상 허용" is offered
    rule: Optional[str]
    status: str
    created_at: Optional[str]
    expires_at: Optional[str]
    decided_at: Optional[str]
    plain: str = ""  # 📋 쉬운 말: shown first, the technical summary goes under "자세히"
    run_id: Optional[int] = None
    node_id: Optional[str] = None
    # 🔑 a recipe step's request: {"node", "name": "3. 토리" ("" for older ones),
    # "offer": {"grant", "label"?, "all"?} | null, "unseen"?: true (🌐 an address the app did not see in this run)}
    # (offer: what "허용하고, 이 단계에서는 늘 …" would remember; null: nothing can be, e.g. joined commands)
    step: Optional[dict[str, Any]] = None
    note: str = ""  # said once, in the decision's answer (e.g. the step could not be found to remember it)


def grant_offer(
    tool: str, rule: Optional[str], command: Optional[str], look: step_grants.Look = step_grants.NOTHING
) -> Optional[dict[str, Any]]:
    """🔑 what a request could be remembered as on its step: its bundle (with the bundle's name) or its own rule.
    `all`: the card may also give it to every step of the recipe."""
    grant = step_grants.step_grant(tool, rule, command, look)
    if grant is None or not look.usable:
        return None
    name = step_grants.label(grant)
    offer: dict[str, Any] = {"grant": grant, "label": name} if name else {"grant": grant}
    if grant in step_grants.FOR_ALL_STEPS:
        offer["all"] = True
    return offer


class LookAt:
    """What the app itself knows about a recipe step's request: whether it saw the address in this run (🌐), and
    whether the paths are in the office folder (📂)."""

    def __init__(
        self,
        found: FoundPages,
        approvals: ApprovalRepository,
        runs: RunRepository,
        workplaces: WorkplaceDirectory,
        folder: FolderGuard,
        members: MemberDirectory,
    ) -> None:
        self.members = members
        self.found, self.approvals, self.runs = found, approvals, runs
        self.workplaces, self.folder = workplaces, folder

    def __call__(self, a: ApprovalRequest) -> step_grants.Look:
        if a.run_id is None or a.node_id is None:
            return step_grants.NOTHING
        who = self.members.find(a.employee_id)
        if who is None or who.permission_mode in NO_STEP_GRANTS:
            return step_grants.Look(url=a.url, usable=False)
        if a.url is not None:
            return step_grants.Look(url=a.url, seen=self._seen(a.run_id, page_key(a.url)))
        if a.command is not None:
            place = self.workplaces.find(a.office_id)
            paths = step_grants.look_paths(a.command, place.workdir) if place else None
            if place is not None and paths is not None:
                return step_grants.Look(workdir=place.workdir, inside=self.folder.inside(place.workdir, paths))
        return step_grants.NOTHING

    def _seen(self, run_id: int, key: Optional[str]) -> bool:
        if key is None:
            return False
        run = self.runs.get(run_id)
        if run is None:
            return False
        if self.found.has(run_key(run_id, run.created_at), key) or filled_in(run.inputs, key):
            return True
        made = run.created_at.replace(tzinfo=None)  # not an older run's request that had the same id
        return any(
            a.allowed and a.created_at.replace(tzinfo=None) >= made and page_key(a.url) == key
            for a in self.approvals.list_for_runs([run_id])
        )


def approval_view(a: ApprovalRequest, note: str = "", look: step_grants.Look = step_grants.NOTHING) -> ApprovalView:
    return ApprovalView(
        id=a.id or 0,
        task_id=a.task_id,
        employee_id=a.employee_id,
        office_id=a.office_id,
        tool=a.tool,
        summary=a.summary,
        detail=a.detail,
        can_remember=a.rule is not None,
        rule=a.rule,
        status=a.status.value,
        created_at=iso(a.created_at),
        expires_at=iso(a.expires_at),
        decided_at=iso(a.decided_at),
        plain=a.plain,
        run_id=a.run_id,
        node_id=a.node_id,
        step=(_step_view(a, look) if a.run_id is not None and a.node_id is not None else None),
        note=note,
    )


def _step_view(a: ApprovalRequest, look: step_grants.Look) -> dict[str, Any]:
    step: dict[str, Any] = {
        "node": a.node_id,
        "name": a.step_name,
        "offer": grant_offer(a.tool, a.rule, a.command, look),
    }
    if a.tool == "WebFetch" and a.is_pending and not look.seen and not step_grants.is_gov_page(a.url):
        step["unseen"] = True
    return step


@dataclass(frozen=True)
class Verdict:
    """The answer for the agent: allowed, or refused with a message it can act on."""

    allow: bool
    message: str = ""


async def _diary(tasks: TaskRepository, bus: EventBus, a: ApprovalRequest, text: str) -> None:
    entry = tasks.append_log(a.task_id, LogKind.SYSTEM, text)
    await bus.publish(TaskLogged(office_id=a.office_id, employee_id=a.employee_id, entry=entry))


def _step_covers(
    git: Optional[GitGuard],
    granted: tuple[str, ...],
    ask: ApprovalRequest,
    tool: str,
    command: Optional[str],
    workdir: Optional[str],
    look: step_grants.Look = step_grants.NOTHING,
) -> bool:
    """The step's grants let it through: its exact rule, or a bundle's grammar — and for git, only while the
    folder's own git runs nothing (hooks, config programs a file tool could have written)."""
    if ask.rule is not None and ask.rule in granted:
        return True
    if not step_grants.covers(granted, ask.rule, tool, command, look):
        return False
    if not step_grants.is_git_command(command):
        return True
    return git is not None and workdir is not None and not git.runs_code(workdir)


class RequestApproval:
    """Called (through MCP) by a running claude that needs permission. Waits for the owner, then answers.

    `task_id` comes from the run's one-time token, never from what the agent sends."""

    def __init__(
        self,
        approvals: ApprovalRepository,
        tasks: TaskRepository,
        waiter: ApprovalWaiter,
        bus: EventBus,
        wait: timedelta,
        members: MemberDirectory,
        workplaces: Optional[WorkplaceDirectory] = None,
        runs: Optional[RunRepository] = None,
        git: Optional[GitGuard] = None,
        look: Optional[LookAt] = None,
    ) -> None:
        self.look = look  # None: the web and folder bundles let nothing through
        self.approvals, self.tasks, self.waiter, self.bus, self.wait = approvals, tasks, waiter, bus, wait
        self.members, self.workplaces, self.runs = members, workplaces, runs
        self.git = git  # None: a bundle's git command is never let through without asking
        # auto-refusals already written to a task's diary: an agent stuck in a loop gets one line, not hundreds
        self._noted: set[tuple[int, str]] = set()

    async def _refuse(self, ask: ApprovalRequest, key: str, diary: str, message: str) -> Verdict:
        if (ask.task_id, key) not in self._noted:
            self._noted.add((ask.task_id, key))
            await _diary(self.tasks, self.bus, ask, diary)
        return Verdict(False, message)

    async def __call__(self, task_id: int, tool: str, tool_input: dict) -> Verdict:  # type: ignore[type-arg]
        task = self.tasks.get(task_id)
        if task is None or task.status is not TaskStatus.RUNNING:
            return Verdict(False, CANCELLED_MESSAGE)
        place = self.workplaces.find(task.office_id) if self.workplaces else None
        member = self.members.find(task.employee_id)
        ask = ApprovalRequest.ask(
            task_id=task_id,
            employee_id=task.employee_id,
            office_id=task.office_id,
            tool=tool,
            tool_input=tool_input,
            wait=self.wait,
            workdir=place.workdir if place else None,
            run_id=task.run_id if task.kind is TaskKind.WORKFLOW else None,
            node_id=task.node_id if task.kind is TaskKind.WORKFLOW else None,
            step_name=self._step_name(task, member),
        )
        # "항상 허용" saved while this claude was already running: its --allowedTools is from the start, so the rule
        # is honoured here. The rule is recomputed from this very request, so it matches exactly what was saved.
        if member is not None and ask.rule and ask.rule in member.allowed_tools:
            if (task_id, f"rule:{ask.rule}") not in self._noted:
                self._noted.add((task_id, f"rule:{ask.rule}"))
                await _diary(self.tasks, self.bus, ask, f"✅ 항상 허용 목록에 있어 바로 허용했어요: {ask.rule}")
            return Verdict(True)
        # 🔑 the step's grants (its run's copy, which "이 단계에서는 늘 허용" also adds to while it runs)
        command = tool_input.get("command") if tool == "Bash" else None
        granted = step_grants_of(self.runs, task, member) if member is not None else ()
        command = command if isinstance(command, str) else None
        look = self.look(ask) if granted and self.look else step_grants.NOTHING
        if granted and _step_covers(self.git, granted, ask, tool, command, place.workdir if place else None, look):
            key = f"step:{ask.summary if look.url else ask.rule or ask.summary}"
            if (task_id, key) not in self._noted:
                self._noted.add((task_id, key))
                by_page = look.seen and not step_grants.is_gov_page(look.url) and ask.rule not in granted
                why = "이번 실행에서 찾은 페이지라" if by_page else "이 단계 허락에 있어"
                await _diary(self.tasks, self.bus, ask, f"✅ {why} 바로 허용했어요: {ask.summary}")
            return Verdict(True)
        # The same question still waiting: claude dropped its earlier call (or retried it), so this one waits on the
        # request the owner already sees instead of adding a copy of it.
        waiting = self.approvals.list_pending_for_task(task_id)
        same = next((p for p in waiting if p.fingerprint == ask.fingerprint), None)
        if same is None:
            if self.approvals.count_for_task(task_id) >= MAX_PER_TASK:
                note = f"🚫 승인 요청이 너무 많아 이 업무의 요청은 바로 거절해요: {ask.summary}"
                return await self._refuse(ask, "too-many", note, TOO_MANY_MESSAGE)
            if self.approvals.refused_since(task_id, ask.fingerprint, utcnow() - RETRY_WINDOW):
                note = f"🚫 방금 거절된 요청이라 바로 거절했어요: {ask.summary}"
                return await self._refuse(ask, ask.fingerprint, note, REPEAT_MESSAGE)

        a = same or self.approvals.add(ask)
        self.waiter.open(a.id)  # type: ignore[arg-type]
        try:
            if same is None:
                await _diary(self.tasks, self.bus, a, f"🙋 승인 요청: {a.summary}")
                await self.bus.publish(ApprovalChanged(approval=a))
            await self.waiter.wait(a.id, a.seconds_left(utcnow()))  # type: ignore[arg-type]
        except BaseException:  # the CLI went away while asking (killed, cancelled), or announcing it failed
            # a dropped call torn down late must not close the request its retry is still waiting on
            if self.waiter.discard(a.id) == 0:  # type: ignore[arg-type]
                await self._end(a.id, "cancel", "🙅 승인 요청이 닫혔어요")  # type: ignore[arg-type]
            raise
        self.waiter.discard(a.id)  # type: ignore[arg-type]
        current = await self._end(a.id, "expire", "⏰ 응답이 없어 거절됐어요")  # type: ignore[arg-type]
        if current is None:
            return Verdict(False, CANCELLED_MESSAGE)
        return Verdict(True) if current.allowed else Verdict(False, current.message)

    def _step_name(self, task: Task, member: Optional[Member]) -> str:
        """ "3. 토리": the step's place in its run and who works on it (shown on the approval card's button)."""
        if self.runs is None or task.kind is not TaskKind.WORKFLOW or task.run_id is None or task.node_id is None:
            return ""
        run = self.runs.get(task.run_id)
        if run is None or task.node_id not in run.states:
            return ""
        return f"{run.order().index(task.node_id) + 1}. {member.name if member else '직원'}"

    async def _end(self, approval_id: int, how: str, diary: str) -> Optional[ApprovalRequest]:
        """Close the request if nobody decided it yet; return its final state."""
        a = self.approvals.get(approval_id)
        if a is None:
            return None
        if a.is_pending:
            getattr(a, how)()
            if self.approvals.close(a):
                await _diary(self.tasks, self.bus, a, diary)
                await self.bus.publish(ApprovalChanged(approval=a))
            else:  # decided in the meantime
                a = self.approvals.get(approval_id) or a
        return a


STEP_ONLY_ALLOW = "'이 단계에서는 늘 허용'은 허용할 때만 고를 수 있어요."
STEP_CANT = "이 요청은 단계에 기억할 수 없어요."
STEP_CHANGED = "그사이 이 요청에 대해 아는 것이 바뀌었어요. 화면을 새로고침하고 다시 골라 주세요."
STEP_NOT_ALL = "이 요청은 모든 단계에 기억할 수 없어요. 이 단계에서만 기억해 주세요."
STEP_FULL = "이 단계의 허락이 가득 차서 기억하지 못했어요. 레시피의 🔑에서 안 쓰는 허락을 빼면 다시 기억해요."
STEP_OTHER = "레시피의 그 단계 담당이 바뀌어 기억하지 못했어요."
STEP_BUSY = "그사이 레시피가 바뀌어 기억하지 못했어요. 다시 해 주세요."
STEP_RUN_LATER = "이번 실행에는 바로 적용하지 못했어요. 다음 실행부터 묻지 않아요."
SAVE_TRIES = 5


class DecideApproval:
    """The owner answers from the office screen. The only way a request is ever approved."""

    def __init__(  # noqa: PLR0913
        self,
        approvals: ApprovalRepository,
        tasks: TaskRepository,
        allowlist: ToolAllowlist,
        waiter: ApprovalWaiter,
        bus: EventBus,
        workflows: Optional[WorkflowRepository] = None,
        runs: Optional[RunRepository] = None,
        look: Optional[LookAt] = None,
    ) -> None:
        self.look = look
        self.approvals, self.tasks = approvals, tasks
        self.allowlist, self.waiter, self.bus = allowlist, waiter, bus
        self.workflows, self.runs = workflows, runs

    async def __call__(
        self,
        approval_id: int,
        allow: bool,
        remember: bool = False,
        remember_step: bool = False,
        remember_all: bool = False,
        shown: Optional[str] = None,
    ) -> ApprovalView:
        """`shown`: the grant the card's button named (🔑). What the app knows may have changed since the card was
        drawn (another step's search found the page): never remember something else than the owner read."""
        a = self.approvals.get(approval_id)
        if a is None:
            raise NotFound("승인 요청을 찾을 수 없어요.")
        if not a.is_pending:  # before the remember_step checks: a decided request says so, not "can't remember"
            raise Conflict("이미 처리된 승인 요청이에요.")
        look = self.look(a) if self.look else step_grants.NOTHING
        grant = self._step_grant(a, allow, look) if remember_step or remember_all else None
        if remember_all and grant not in step_grants.FOR_ALL_STEPS:
            raise Invalid(STEP_NOT_ALL)
        if grant is not None and shown is not None and shown != grant:
            fits = shown == a.rule or step_grants.covers((shown,), None, a.tool, a.command, look)
            if not fits or (remember_all and shown not in step_grants.FOR_ALL_STEPS):
                raise Invalid(STEP_CHANGED)  # not a conflict: the card stays, nothing was decided
            grant = step_grants.check(shown)
        a.decide(allow, remember)
        if remember:  # check before closing, so a full list never leaves a decision half done
            self.allowlist.ensure_room(a.employee_id, a.rule)  # type: ignore[arg-type]
        if not self.approvals.close(a):
            raise Conflict("이미 처리된 승인 요청이에요.")
        # the decision is final from here: the waiting agent is told no matter what happens next
        self.waiter.wake(a.id)  # type: ignore[arg-type]
        text = "✅ 허용됨" if allow else "🚫 거절됨"
        try:
            if remember:
                await self.allowlist.allow(a.employee_id, a.rule)  # type: ignore[arg-type]
                text = f"{text} (항상 허용: {a.rule})"
        except DomainError as exc:  # e.g. the list filled up in between: allowed once, not remembered
            log.warning("approval %s: could not remember %s: %s", a.id, a.rule, exc)
            text = f"{text} (항상 허용은 저장하지 못했어요)"
            remember = False
        note = ""
        if grant is not None:
            note = await self._remember_step(a, grant, remember_all)
            where = "모든 단계" if remember_all else "이 단계"
            if remember_all and not note and (left := self._left_out(a, grant)):
                where = f"{left}개를 뺀 모든 단계"  # no room there
            name = step_grants.label(grant) or grant
            if not note:
                text = f"{text} ({where}에서 늘 허용: {name})"
            elif note == STEP_RUN_LATER:  # remembered on the recipe, not on this run
                text = f"{text} ({where}에서 늘 허용: {name} — {note})"
            else:
                text = f"{text} ({note})"
        await _diary(self.tasks, self.bus, a, text)
        await self.bus.publish(ApprovalChanged(approval=a))
        if remember:
            await self._allow_the_same(a)
        if grant is not None and not note:
            await self._allow_the_same_step(a, grant, remember_all)
        return approval_view(a, note, look)

    def _step_grant(self, a: ApprovalRequest, allow: bool, look: step_grants.Look) -> str:
        """🔑 what "이 단계에서는 늘 허용" adds for this request (checked before anything is decided)."""
        if not allow:
            raise Invalid(STEP_ONLY_ALLOW)
        grant = step_grants.step_grant(a.tool, a.rule, a.command, look)
        if a.run_id is None or a.node_id is None or grant is None or self.runs is None or self.workflows is None:
            raise Invalid(STEP_CANT)
        if not look.usable:
            raise Invalid(STEP_CANT)
        return grant

    def _left_out(self, a: ApprovalRequest, grant: str) -> int:
        """Steps with someone on them that had no room for the grant."""
        run = self.runs.get(a.run_id) if self.runs is not None and a.run_id is not None else None
        wf = self.workflows.get(run.workflow_id) if self.workflows and run and run.workflow_id is not None else None
        return sum(n.employee_id is not None and grant not in n.grants for n in wf.nodes) if wf else 0

    async def _remember_step(self, a: ApprovalRequest, grant: str, everywhere: bool = False) -> str:
        """Add the grant to the saved recipe's step and to this run's copy. "" when remembered, else why not (the
        request stays allowed once)."""
        assert self.runs is not None and self.workflows is not None and a.run_id is not None and a.node_id is not None
        run = self.runs.get(a.run_id)
        if run is None or run.workflow_id is None:
            return STEP_GONE
        note = await self._remember_on_recipe(run.workflow_id, a, grant, everywhere)
        if note:
            return note
        for _ in range(SAVE_TRIES):  # the run moves on by itself meanwhile: try again on a fresh copy
            run = self.runs.get(a.run_id)
            if run is None or a.node_id not in run.states:
                return ""  # nothing left of this run to ask again
            version = run.version
            try:
                if not (run.grant_all(a.node_id, grant) if everywhere else run.grant(a.node_id, grant)):
                    return ""  # it had it already
            except DomainError:  # full: the recipe has it, this run goes on asking
                return STEP_RUN_LATER
            if self.runs.save(run, expect=version):
                await self.bus.publish(RunChanged(run=run))
                return ""
        return STEP_RUN_LATER  # the recipe has it; this run kept changing under us

    async def _remember_on_recipe(self, workflow_id: int, a: ApprovalRequest, grant: str, everywhere: bool) -> str:
        assert self.workflows is not None and a.node_id is not None
        for _ in range(SAVE_TRIES):
            wf = self.workflows.get(workflow_id)
            node = next((n for n in wf.nodes if n.id == a.node_id), None) if wf else None
            if wf is None or node is None:
                return STEP_GONE
            if node.employee_id != a.employee_id:  # never give one employee's grant to another
                return STEP_OTHER
            version = wf.version
            try:
                if not (wf.grant_all(a.node_id, grant) if everywhere else wf.grant(a.node_id, grant)):
                    return ""
            except Invalid:
                return STEP_FULL
            if self.workflows.save(wf, expect=version):
                await self.bus.publish(WorkflowSaved(workflow=wf))
                return ""
        return STEP_BUSY

    async def _allow_the_same_step(self, a: ApprovalRequest, grant: str, everywhere: bool = False) -> None:
        """The owner just allowed this for the step (or every step): the other waiting requests it covers there stop
        waiting. Another step's only if it really got the grant and still has the employee who asked."""
        run = self.runs.get(a.run_id) if everywhere and self.runs is not None and a.run_id is not None else None
        given = {(n.id, n.employee_id) for n in run.nodes if grant in n.grants} if run else set()
        shown = f"✅ 허용됨 (이 단계에서 늘 허용: {step_grants.label(grant) or grant})"
        same_step = (a.run_id, a.node_id, a.employee_id)
        for other in self.approvals.list_pending(a.office_id):
            if other.id == a.id or (
                (other.run_id, other.node_id, other.employee_id) != same_step
                and not (other.run_id == a.run_id and (other.node_id, other.employee_id) in given)
            ):
                continue
            look = self.look(other) if self.look else step_grants.NOTHING
            if not look.usable or not step_grants.covers((grant,), other.rule, other.tool, other.command, look):
                continue
            if grant != other.rule and step_grants.is_git_command(other.command):
                continue  # a bundle's git command: the folder's git is not checked here, so the owner answers it
            other.decide(True)
            if not self.approvals.close(other):
                continue
            self.waiter.wake(other.id)  # type: ignore[arg-type]
            await _diary(self.tasks, self.bus, other, shown)
            await self.bus.publish(ApprovalChanged(approval=other))

    async def _allow_the_same(self, a: ApprovalRequest) -> None:
        """The owner just said "always" for this rule: the same employee's other requests for it stop waiting."""
        for other in self.approvals.list_pending(a.office_id):
            if other.employee_id != a.employee_id or other.rule != a.rule or other.id == a.id:
                continue
            other.decide(True)
            if not self.approvals.close(other):  # decided or closed in the meantime
                continue
            self.waiter.wake(other.id)  # type: ignore[arg-type]
            await _diary(self.tasks, self.bus, other, f"✅ 허용됨 (항상 허용: {a.rule})")
            await self.bus.publish(ApprovalChanged(approval=other))


class ListApprovals:
    def __init__(self, approvals: ApprovalRepository, look: Optional[LookAt] = None) -> None:
        self.approvals, self.look = approvals, look

    def view(self, a: ApprovalRequest) -> ApprovalView:
        return approval_view(a, look=self.look(a) if self.look and a.is_pending else step_grants.NOTHING)

    def __call__(self, office_id: int) -> list[ApprovalView]:
        return [self.view(a) for a in self.approvals.list_pending(office_id)]


class CloseTaskApprovals:
    """A task ended: any question it still had open is closed and its waiting caller released."""

    def __init__(self, approvals: ApprovalRepository, waiter: ApprovalWaiter, bus: EventBus) -> None:
        self.approvals, self.waiter, self.bus = approvals, waiter, bus

    async def __call__(self, task_id: int) -> None:
        await self._close(self.approvals.list_pending_for_task(task_id))

    async def all(self) -> None:
        """Shutting down: release every caller still waiting, so nothing outlives the app."""
        await self._close(self.approvals.list_pending())

    async def _close(self, pending: list[ApprovalRequest]) -> None:
        for a in pending:
            if a.cancel() and self.approvals.close(a):
                await self.bus.publish(ApprovalChanged(approval=a))
            self.waiter.wake(a.id)  # type: ignore[arg-type]
