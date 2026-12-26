from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from ...shared.domain import DomainEvent
from .approval import ApprovalRequest
from .division_issue import DivisionNote
from .issue import Issue, MeetingNote
from .publication import Publication
from .schedule import Schedule
from .task import LogEntry, Task, TaskStatus
from .workflow import Workflow
from .workflow_run import WorkflowRun


@dataclass(frozen=True, kw_only=True)
class TaskChanged(DomainEvent):
    """Created or changed status. Carries a snapshot for live views."""

    task: Task


@dataclass(frozen=True, kw_only=True)
class TaskStarted(DomainEvent):
    task_id: int
    employee_id: int


@dataclass(frozen=True, kw_only=True)
class TaskFinished(DomainEvent):
    task_id: int
    employee_id: int
    status: TaskStatus


@dataclass(frozen=True, kw_only=True)
class TaskLogged(DomainEvent):
    office_id: int
    employee_id: int
    entry: LogEntry


@dataclass(frozen=True, kw_only=True)
class AgentSessionSeen(DomainEvent):
    """The agent is now on this claude session (None = forget it and start fresh next time)."""

    employee_id: int
    session_id: Optional[str]


@dataclass(frozen=True, kw_only=True)
class ApprovalChanged(DomainEvent):
    """Asked, decided, expired or cancelled. Carries a snapshot for live views."""

    approval: ApprovalRequest


@dataclass(frozen=True, kw_only=True)
class IssueChanged(DomainEvent):
    """Posted, edited or moved to another stage. Carries a snapshot for live views."""

    issue: Issue


@dataclass(frozen=True, kw_only=True)
class MeetingNoted(DomainEvent):
    """Someone said something in a meeting (agent output: shown as text only)."""

    office_id: int
    note: MeetingNote


@dataclass(frozen=True, kw_only=True)
class WorkflowSaved(DomainEvent):
    """A 🧩 workflow was made or changed (also: a node lost its employee)."""

    workflow: Workflow


@dataclass(frozen=True, kw_only=True)
class WorkflowRemoved(DomainEvent):
    office_id: int
    workflow_id: int


@dataclass(frozen=True, kw_only=True)
class ScheduleSaved(DomainEvent):
    """A ⏰ schedule was made or changed, or its time came round (run, skipped or missed)."""

    schedule: Schedule


@dataclass(frozen=True, kw_only=True)
class ScheduleRemoved(DomainEvent):
    office_id: int
    workflow_id: int
    schedule_id: int


@dataclass(frozen=True, kw_only=True)
class RunChanged(DomainEvent):
    """A workflow run started, moved on, stopped or ended. Carries a snapshot for live views."""

    run: WorkflowRun


@dataclass(frozen=True, kw_only=True)
class ResultEdited(DomainEvent):
    """✏️ the owner changed a finished run's 결과물 (or went back to the original). Only for live views: the run
    itself did not change, so nothing that follows runs (📤 🤖, 🔀) reacts."""

    run: WorkflowRun


@dataclass(frozen=True, kw_only=True)
class DivisionIssueChanged(DomainEvent):
    """🏢 a division issue moved (or one of its team issues did): the board reads it again."""

    division_id: int
    issue_id: int


@dataclass(frozen=True, kw_only=True)
class DivisionNoted(DomainEvent):
    """Someone said something in a division meeting (agent output: shown as text only)."""

    division_id: int
    note: DivisionNote


@dataclass(frozen=True, kw_only=True)
class PublicationAdded(DomainEvent):
    """📤 a run was published (or a try failed)."""

    publication: Publication
