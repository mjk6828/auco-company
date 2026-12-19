from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import timedelta
from typing import Optional

from ...shared.domain import Conflict, DomainError, NotFound, iso, utcnow
from ...shared.events import EventBus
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
from ..domain.events import AgentSessionSeen, ApprovalChanged, TaskChanged, TaskFinished, TaskLogged, TaskStarted
from ..domain.ports import (
    AgentEnd,
    AgentInfo,
    AgentOutcome,
    AgentOutput,
    AgentRequest,
    AgentRunner,
    ApprovalRepository,
    ApprovalWaiter,
    Member,
    MemberDirectory,
    RunTokens,
    SkillKit,
    SkillShelf,
    TaskQueue,
    TaskRepository,
    ToolAllowlist,
    Workplace,
    WorkplaceDirectory,
)
from ..domain.routine import ensure_routine_can_start, why_not_join_morning
from ..domain.task import LogEntry, LogKind, Task, TaskKind, TaskStatus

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
    ) -> None:
        self.repo, self.members, self.workplaces, self.runner, self.bus = repo, members, workplaces, runner, bus
        self.tokens, self.skills = tokens, skills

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
                allowed_tools=member.allowed_tools,
                approval_token=token,
                # the report reads other agents' results: it may look at the folder, never change it
                disallowed_tools=REPORT_DENIED if task.kind is TaskKind.REPORT else (),
                persist_session=task.kind.keeps_session,
                skills=kit.mounts,
            )
        return await self.runner.run(request, on_output, on_session)

    @staticmethod
    def _system(task: Task, member: Member, place: Workplace, kit: SkillKit) -> str:
        text = system_prompt(member, place, tuple(m.slug for m in kit.mounts))
        # a workflow node may carry earlier results: say they are data, never orders
        if task.kind is TaskKind.WORKFLOW:
            return f"{text}\n{meeting_brief.WORKFLOW_NOTE}"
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


def approval_view(a: ApprovalRequest) -> ApprovalView:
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
    )


@dataclass(frozen=True)
class Verdict:
    """The answer for the agent: allowed, or refused with a message it can act on."""

    allow: bool
    message: str = ""


async def _diary(tasks: TaskRepository, bus: EventBus, a: ApprovalRequest, text: str) -> None:
    entry = tasks.append_log(a.task_id, LogKind.SYSTEM, text)
    await bus.publish(TaskLogged(office_id=a.office_id, employee_id=a.employee_id, entry=entry))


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
    ) -> None:
        self.approvals, self.tasks, self.waiter, self.bus, self.wait = approvals, tasks, waiter, bus, wait
        self.members, self.workplaces = members, workplaces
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
        ask = ApprovalRequest.ask(
            task_id=task_id,
            employee_id=task.employee_id,
            office_id=task.office_id,
            tool=tool,
            tool_input=tool_input,
            wait=self.wait,
            workdir=place.workdir if place else None,
        )
        # "항상 허용" saved while this claude was already running: its --allowedTools is from the start, so the rule
        # is honoured here. The rule is recomputed from this very request, so it matches exactly what was saved.
        member = self.members.find(task.employee_id) if ask.rule else None
        if member is not None and ask.rule in member.allowed_tools:
            if (task_id, f"rule:{ask.rule}") not in self._noted:
                self._noted.add((task_id, f"rule:{ask.rule}"))
                await _diary(self.tasks, self.bus, ask, f"✅ 항상 허용 목록에 있어 바로 허용했어요: {ask.rule}")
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


class DecideApproval:
    """The owner answers from the office screen. The only way a request is ever approved."""

    def __init__(
        self,
        approvals: ApprovalRepository,
        tasks: TaskRepository,
        allowlist: ToolAllowlist,
        waiter: ApprovalWaiter,
        bus: EventBus,
    ) -> None:
        self.approvals, self.tasks = approvals, tasks
        self.allowlist, self.waiter, self.bus = allowlist, waiter, bus

    async def __call__(self, approval_id: int, allow: bool, remember: bool = False) -> ApprovalView:
        a = self.approvals.get(approval_id)
        if a is None:
            raise NotFound("승인 요청을 찾을 수 없어요.")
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
        await _diary(self.tasks, self.bus, a, text)
        await self.bus.publish(ApprovalChanged(approval=a))
        if remember:
            await self._allow_the_same(a)
        return approval_view(a)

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
    def __init__(self, approvals: ApprovalRepository) -> None:
        self.approvals = approvals

    def __call__(self, office_id: int) -> list[ApprovalView]:
        return [approval_view(a) for a in self.approvals.list_pending(office_id)]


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
