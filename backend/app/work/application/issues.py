"""Issue use cases: the office board (📌), and the issue's way from posting to review."""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import Optional

from ...shared.domain import Conflict, Invalid, NotFound, iso
from ...shared.events import EventBus
from ..domain import meeting_brief as brief
from ..domain.events import IssueChanged, MeetingNoted, TaskChanged
from ..domain.issue import Issue, IssueStatus, MeetingNote, NoteKind, Priority
from ..domain.ports import IssueRepository, Member, MemberDirectory, TaskQueue, TaskRepository, WorkplaceDirectory
from ..domain.task import Task, TaskKind, TaskStatus
from .use_cases import CancelTask, TaskView, task_view

log = logging.getLogger(__name__)


# ---------- read models ----------


@dataclass(frozen=True)
class PlanItemView:
    assignee_id: int
    prompt: str
    after: list[int]


@dataclass(frozen=True)
class PlanView:
    summary: str
    tasks: list[PlanItemView]


@dataclass(frozen=True)
class IssueView:
    id: int
    office_id: int
    title: str
    body: str
    priority: str
    status: str
    lead_id: Optional[int]
    rounds: int
    meetings: int
    attendees: list[int]
    plan: Optional[PlanView]
    report: Optional[str]
    notes: list[str]
    failure: Optional[str]
    created_at: Optional[str]
    updated_at: Optional[str]


@dataclass(frozen=True)
class NoteView:
    id: int
    issue_id: int
    meeting: int
    speaker_id: int
    kind: str
    round: int
    text: str
    created_at: Optional[str]


@dataclass(frozen=True)
class IssueDetail:
    issue: IssueView
    minutes: list[NoteView]
    tasks: list[TaskView]


def issue_view(i: Issue) -> IssueView:
    plan = (
        PlanView(i.plan.summary, [PlanItemView(t.assignee_id, t.prompt, list(t.after)) for t in i.plan.items])
        if i.plan
        else None
    )
    return IssueView(
        id=i.id or 0,
        office_id=i.office_id,
        title=i.title,
        body=i.body,
        priority=i.priority.value,
        status=i.status.value,
        lead_id=i.lead_id,
        rounds=i.rounds,
        meetings=i.meetings,
        attendees=list(i.attendees),
        plan=plan,
        report=i.report,
        notes=list(i.notes),
        failure=i.failure,
        created_at=iso(i.created_at),
        updated_at=iso(i.updated_at),
    )


def note_view(n: MeetingNote) -> NoteView:
    return NoteView(
        id=n.id or 0,
        issue_id=n.issue_id,
        meeting=n.meeting,
        speaker_id=n.speaker_id,
        kind=n.kind.value,
        round=n.round,
        text=n.text,
        created_at=iso(n.created_at),
    )


def _load(issues: IssueRepository, issue_id: int) -> Issue:
    issue = issues.get(issue_id)
    if issue is None:
        raise NotFound("이슈를 찾을 수 없어요.")
    return issue


# ---------- the board ----------


class PostIssue:
    """📌 이슈 등록."""

    def __init__(self, issues: IssueRepository, workplaces: WorkplaceDirectory, bus: EventBus) -> None:
        self.issues, self.workplaces, self.bus = issues, workplaces, bus

    async def __call__(self, office_id: int, title: str, body: str = "", priority: str = "normal") -> IssueView:
        if self.workplaces.find(office_id) is None:
            raise NotFound("사무실을 찾을 수 없어요.")
        issue = self.issues.add(Issue.post(office_id, title, body, Priority.parse(priority)))
        await self.bus.publish(IssueChanged(issue=issue))
        return issue_view(issue)


class EditIssue:
    def __init__(self, issues: IssueRepository, bus: EventBus) -> None:
        self.issues, self.bus = issues, bus

    async def __call__(
        self, issue_id: int, title: Optional[str] = None, body: Optional[str] = None, priority: Optional[str] = None
    ) -> IssueView:
        issue = _load(self.issues, issue_id)
        issue.edit(title, body, Priority.parse(priority) if priority is not None else None)
        self.issues.save(issue)
        await self.bus.publish(IssueChanged(issue=issue))
        return issue_view(issue)


class ListIssues:
    def __init__(self, issues: IssueRepository) -> None:
        self.issues = issues

    def __call__(self, office_id: int, status: Optional[str] = None) -> list[IssueView]:
        if status is not None:
            try:
                wanted: Optional[IssueStatus] = IssueStatus(status)
            except ValueError:
                raise Invalid("알 수 없는 이슈 상태예요.") from None
        else:
            wanted = None
        return [issue_view(i) for i in self.issues.list_by_office(office_id, wanted)]


class GetIssue:
    """The issue with every meeting's minutes and the tasks it made."""

    def __init__(self, issues: IssueRepository, tasks: TaskRepository) -> None:
        self.issues, self.tasks = issues, tasks

    def __call__(self, issue_id: int) -> IssueDetail:
        issue = _load(self.issues, issue_id)
        return IssueDetail(
            issue=issue_view(issue),
            minutes=[note_view(n) for n in self.issues.notes(issue_id)],
            tasks=[task_view(t) for t in self.tasks.list_by_issue(issue_id)],
        )


class CloseIssue:
    """닫기: the owner drops the issue. Its meeting turns and tasks still waiting or running are cancelled."""

    def __init__(self, issues: IssueRepository, tasks: TaskRepository, cancel: CancelTask, bus: EventBus) -> None:
        self.issues, self.tasks, self.cancel, self.bus = issues, tasks, cancel, bus

    async def __call__(self, issue_id: int) -> IssueView:
        issue = _load(self.issues, issue_id)
        issue.close()
        self.issues.save(issue)  # closed first: nothing that finishes from now on moves it on
        await self.bus.publish(IssueChanged(issue=issue))
        for task in self.tasks.list_by_issue(issue_id):
            if task.is_active:
                await self._stop(task.id)  # type: ignore[arg-type]
        return issue_view(issue)

    async def _stop(self, task_id: int) -> None:
        # a task whose claude is just spawning can't be stopped for a moment: try again briefly
        for _ in range(CANCEL_TRIES):
            try:
                return await self.cancel(task_id)
            except Conflict:
                await asyncio.sleep(0.1)
        log.warning("task %s kept running after its issue was closed", task_id)


CANCEL_TRIES = 30


class ClearOfficeIssues:
    """The office closed: its board goes with it (the employees' tasks are cleared through staff)."""

    def __init__(self, issues: IssueRepository) -> None:
        self.issues = issues

    def __call__(self, office_id: int) -> None:
        self.issues.delete_by_office(office_id)


# ---------- the meeting ----------

NO_LEAD = "팀장이 없어요. 직원 정보에서 👑 팀장을 먼저 정해 주세요."


def _lead_of(members: MemberDirectory, office_id: int) -> Member:
    lead = next((m for m in members.members_of(office_id) if m.is_lead), None)
    if lead is None:
        raise Invalid(NO_LEAD)
    return lead


class _Meeting:
    """Shared steps: put a turn in an employee's queue, write the minutes, stop the issue when it can't go on."""

    def __init__(
        self, issues: IssueRepository, tasks: TaskRepository, members: MemberDirectory, queue: TaskQueue, bus: EventBus
    ) -> None:
        self.issues, self.tasks, self.members, self.queue, self.bus = issues, tasks, members, queue, bus

    async def _save(self, issue: Issue, expect: Optional[IssueStatus] = None) -> bool:
        """False: the issue moved on meanwhile (closed by the owner): stop here, change nothing more."""
        if not self.issues.save(issue, expect):
            return False
        await self.bus.publish(IssueChanged(issue=issue))
        return True

    def _ensure_idle(self, issue: Issue) -> None:
        if any(t.is_active for t in self.tasks.list_by_issue(issue.id)):  # type: ignore[arg-type]
            raise Conflict("이 이슈의 이전 업무가 아직 끝나지 않았어요. 끝난 뒤 다시 시도해 주세요.")

    async def _turn(self, issue: Issue, kind: TaskKind, member: Member, prompt: str) -> None:
        # a meeting turn remembers which meeting it belongs to: a late answer from an earlier one is ignored
        task = self.tasks.add(
            Task.assign(issue.office_id, member.id, prompt, kind, issue_id=issue.id, issue_step=issue.meetings)
        )
        await self.bus.publish(TaskChanged(task=task))
        self.queue.submit(member.id, task.id)  # type: ignore[arg-type]

    async def _open(self, issue: Issue, lead: Member) -> None:
        others = [m for m in self.members.members_of(issue.office_id) if m.id != lead.id]
        await self._turn(issue, TaskKind.MEETING_OPEN, lead, brief.open_prompt(issue, others))

    async def _note(self, issue: Issue, speaker_id: int, kind: NoteKind, round_: int, text: str) -> None:
        note = self.issues.add_note(MeetingNote.said(issue.id, speaker_id, kind, round_, text, issue.meetings))  # type: ignore[arg-type]
        await self.bus.publish(MeetingNoted(office_id=issue.office_id, note=note))

    async def _fail(self, issue: Issue, reason: str) -> None:
        before = issue.status
        issue.fail(reason)
        await self._save(issue, expect=before)


class StartIssue(_Meeting):
    """📋 이슈 처리: the lead takes the issue and opens a meeting (also after a failure)."""

    async def __call__(self, issue_id: int, rounds: int = 1) -> IssueView:
        issue = _load(self.issues, issue_id)
        lead = _lead_of(self.members, issue.office_id)
        self._ensure_idle(issue)
        issue.start_meeting(lead.id, rounds)
        await self._save(issue)
        await self._open(issue, lead)
        return issue_view(issue)


class RethinkIssue(_Meeting):
    """🔁 다시 회의: the owner sends the plan or the report back, with a memo for the team."""

    async def __call__(self, issue_id: int, note: str = "") -> IssueView:
        issue = _load(self.issues, issue_id)
        lead = _lead_of(self.members, issue.office_id)
        self._ensure_idle(issue)
        issue.rethink(lead.id, note)
        await self._save(issue)
        await self._open(issue, lead)
        return issue_view(issue)


class AdvanceIssue(_Meeting):
    """Moves an issue on when one of its tasks ends (subscribed to TaskChanged by main.py)."""

    async def __call__(self, task: Task) -> None:
        if task.issue_id is None or task.is_active:
            return
        issue = self.issues.get(task.issue_id)
        if issue is None or not issue.is_active:
            return  # closed (its tasks were cancelled) or already failed
        if task.kind.is_talk and issue.status is IssueStatus.MEETING and task.issue_step == issue.meetings:
            await self._meeting_turn_ended(issue, task)

    async def _meeting_turn_ended(self, issue: Issue, task: Task) -> None:
        speaker = self.members.find(task.employee_id)
        name = speaker.name if speaker else "직원"
        if task.status is not TaskStatus.DONE:
            word = "취소되어" if task.status is TaskStatus.CANCELLED else "실패해서"
            return await self._fail(issue, f"{name}의 회의 차례가 {word} 회의를 멈췄어요.")
        lead = self.members.find(issue.lead_id) if issue.lead_id else None
        if lead is None:
            return await self._fail(issue, "팀장이 자리에 없어 회의를 멈췄어요.")
        team = self.members.members_of(issue.office_id)
        others = [m for m in team if m.id != lead.id]

        if task.kind is TaskKind.MEETING_OPEN:
            try:
                opening = brief.read_opening(task.result, others)
            except Invalid as exc:
                return await self._fail(issue, str(exc))
            issue.invite(list(opening.attendees))
            if not await self._save(issue, expect=IssueStatus.MEETING):
                return
            await self._note(issue, lead.id, NoteKind.OPEN, 0, opening.speech)
        elif task.kind is TaskKind.MEETING_OPINION:
            done = self._opinions(issue)
            await self._note(
                issue,
                task.employee_id,
                NoteKind.OPINION,
                done // max(len(issue.attendees), 1) + 1,
                brief.note_for(NoteKind.OPINION, task.result),
            )
        else:  # MEETING_CLOSE
            try:
                plan = brief.read_plan(task.result, team)
            except Invalid as exc:
                return await self._fail(issue, f"팀장이 낸 업무 계획을 쓸 수 없어요: {exc}")
            issue.planned(plan)
            if await self._save(issue, expect=IssueStatus.MEETING):
                await self._note(issue, lead.id, NoteKind.CLOSE, 0, plan.summary or "업무 계획을 정리했어요.")
            return
        current = self.issues.get(issue.id)  # type: ignore[arg-type]
        if current is None or current.status is not IssueStatus.MEETING:
            return  # closed while the minutes were being written
        await self._next_turn(issue, lead, team)

    def _opinions(self, issue: Issue) -> int:
        notes = self.issues.notes(issue.id, issue.meetings)  # type: ignore[arg-type]
        return sum(1 for n in notes if n.kind is NoteKind.OPINION)

    async def _next_turn(self, issue: Issue, lead: Member, team: list[Member]) -> None:
        present = {m.id: m for m in team}
        order = [a for _ in range(issue.rounds) for a in issue.attendees]
        done = self._opinions(issue)
        while done < len(order):
            speaker = present.get(order[done])
            if speaker is not None:
                notes = self.issues.notes(issue.id, issue.meetings)  # type: ignore[arg-type]
                names = {m.id: m.name for m in team}
                prompt = brief.opinion_prompt(issue, notes, names, speaker)
                return await self._turn(issue, TaskKind.MEETING_OPINION, speaker, prompt)
            # left the company mid-meeting: the seat stays empty, the meeting goes on
            await self._note(issue, order[done], NoteKind.OPINION, done // len(issue.attendees) + 1, "(자리에 없어요)")
            done += 1
        notes = self.issues.notes(issue.id, issue.meetings)  # type: ignore[arg-type]
        prompt = brief.close_prompt(issue, notes, {m.id: m.name for m in team}, team)
        await self._turn(issue, TaskKind.MEETING_CLOSE, lead, prompt)


STALLED = "진행하던 차례가 사라져 멈췄어요(서버 재시작이나 직원 퇴사). 다시 회의해 주세요."


class FindStalledIssues:
    """An issue the team is working on must always have a task waiting or running. After a restart or when an
    employee leaves (their queue is deleted without events), the ones that lost it are marked failed."""

    def __init__(self, issues: IssueRepository, tasks: TaskRepository, bus: EventBus) -> None:
        self.issues, self.tasks, self.bus = issues, tasks, bus

    def stalled(self) -> list[Issue]:
        found = []
        for status in (IssueStatus.MEETING, IssueStatus.IN_PROGRESS, IssueStatus.REPORTING):
            for issue in self.issues.list_by_status(status):
                if not any(t.is_active for t in self.tasks.list_by_issue(issue.id)):  # type: ignore[arg-type]
                    issue.fail(STALLED)
                    if self.issues.save(issue, expect=status):
                        found.append(issue)
        return found

    async def __call__(self) -> None:
        for issue in self.stalled():
            await self.bus.publish(IssueChanged(issue=issue))
