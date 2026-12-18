"""Issue use cases: the office board (📌), and the issue's way from posting to review."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Optional

from ...shared.domain import Conflict, NotFound, iso
from ...shared.events import EventBus
from ..domain.events import IssueChanged
from ..domain.issue import Issue, MeetingNote, Priority
from ..domain.ports import IssueRepository, TaskRepository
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

    def __init__(self, issues: IssueRepository, bus: EventBus) -> None:
        self.issues, self.bus = issues, bus

    async def __call__(self, office_id: int, title: str, body: str = "", priority: str = "normal") -> IssueView:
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

    def __call__(self, office_id: int) -> list[IssueView]:
        return [issue_view(i) for i in self.issues.list_by_office(office_id)]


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
                try:
                    await self.cancel(task.id)  # type: ignore[arg-type]
                except Conflict:  # just spawning: it runs, but its result no longer moves the issue
                    log.info("issue %s closed while task %s was starting", issue_id, task.id)
        return issue_view(issue)


class ClearOfficeIssues:
    """The office closed: its board goes with it (the employees' tasks are cleared through staff)."""

    def __init__(self, issues: IssueRepository) -> None:
        self.issues = issues

    def __call__(self, office_id: int) -> None:
        self.issues.delete_by_office(office_id)
