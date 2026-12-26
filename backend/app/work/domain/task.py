from __future__ import annotations

from dataclasses import dataclass, field, replace
from datetime import datetime
from enum import Enum
from typing import Optional

from ...shared.domain import Conflict, Invalid, utcnow


class TaskStatus(str, Enum):
    QUEUED = "queued"
    RUNNING = "running"
    DONE = "done"
    FAILED = "failed"
    CANCELLED = "cancelled"


class TaskKind(str, Enum):
    ORDER = "order"  # the owner wrote this order
    ROUTINE = "routine"  # the employee's default work ("▶ 기본 업무")
    MEETING_OPEN = "meeting_open"  # the lead opens an issue's meeting (no tools, structured answer)
    MEETING_OPINION = "meeting_opinion"  # an attendee speaks (no tools)
    MEETING_CLOSE = "meeting_close"  # the lead writes the plan (no tools, structured answer)
    ISSUE = "issue"  # one task of an approved plan (normal work, with tools)
    REPORT = "report"  # the lead puts the plan's results together (normal work, with tools)
    WORKFLOW = "workflow"  # one node of a 🧩 workflow run (normal work, with tools; may carry earlier results)
    DIVISION_OPEN = "division_open"  # 🏢 the head opens a division meeting (no tools)
    DIVISION_OPINION = "division_opinion"  # 🏢 another team's lead speaks (no tools)
    DIVISION_CLOSE = "division_close"  # 🏢 the head proposes the split (no tools, structured answer)
    DIVISION_REPORT = "division_report"  # 🏢 the head puts the team reports together (no tools)

    @property
    def keeps_session(self) -> bool:
        """Runs in (and updates) the employee's work session. Talk and the report don't: what they read is other
        agents' output, which must not stay in anyone's working context. A workflow node may carry earlier
        nodes' results, so it neither continues nor keeps a session either."""
        return (
            self
            not in (
                TaskKind.MEETING_OPEN,
                TaskKind.MEETING_OPINION,
                TaskKind.MEETING_CLOSE,
                TaskKind.REPORT,
                TaskKind.WORKFLOW,
            )
            and not self.is_division
        )

    @property
    def is_talk(self) -> bool:
        """A meeting turn: talking only, no tools, no session kept."""
        return self in (TaskKind.MEETING_OPEN, TaskKind.MEETING_OPINION, TaskKind.MEETING_CLOSE) or self.is_division

    @property
    def is_division(self) -> bool:
        """🏢 a division issue's turn: the head's or a lead's, talking only (other teams' words go in as data)."""
        return self in (
            TaskKind.DIVISION_OPEN,
            TaskKind.DIVISION_OPINION,
            TaskKind.DIVISION_CLOSE,
            TaskKind.DIVISION_REPORT,
        )


# 📥 보고함: the lead's final reports (an issue's or a workflow run's end) that ended, written for the owner to read.
# Other work's results stay in each employee's work log. docs/specs/2026-12-19-final-report.md
REPORTED_STATUSES = (TaskStatus.DONE, TaskStatus.FAILED)
REPORT_KINDS = (TaskKind.REPORT, TaskKind.DIVISION_REPORT)


class LogKind(str, Enum):
    TEXT = "text"
    TOOL = "tool"
    TOOL_RESULT = "tool_result"
    RESULT = "result"
    ERROR = "error"
    SYSTEM = "system"


@dataclass
class LogEntry:
    """Child entity of Task: one short line of the work diary."""

    kind: LogKind
    summary: str
    id: Optional[int] = None
    task_id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)


@dataclass
class Task:
    """Aggregate root: one work order given to one employee."""

    office_id: int
    employee_id: int
    prompt: str
    kind: TaskKind = TaskKind.ORDER
    status: TaskStatus = TaskStatus.QUEUED
    result: Optional[str] = None
    cost_usd: Optional[float] = None
    issue_id: Optional[int] = None  # part of an issue (a meeting turn, a planned task or the lead's report)
    issue_step: Optional[int] = None  # meeting turn: which meeting of the issue; planned task: its plan index
    run_id: Optional[int] = None  # a node of a 🧩 workflow run
    node_id: Optional[str] = None  # which node
    division_issue_id: Optional[int] = None  # 🏢 a turn of this division issue (its step is in issue_step)
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    _new_logs: list[LogEntry] = field(default_factory=list, repr=False, compare=False)

    @classmethod
    def assign(
        cls,
        office_id: int,
        employee_id: int,
        prompt: str,
        kind: TaskKind = TaskKind.ORDER,
        issue_id: Optional[int] = None,
        issue_step: Optional[int] = None,
        run_id: Optional[int] = None,
        node_id: Optional[str] = None,
        division_issue_id: Optional[int] = None,
    ) -> Task:
        if not prompt.strip():
            raise Invalid("업무 내용을 입력해 주세요.")
        return cls(
            office_id=office_id,
            employee_id=employee_id,
            prompt=prompt.strip(),
            kind=kind,
            issue_id=issue_id,
            issue_step=issue_step,
            run_id=run_id,
            node_id=node_id,
            division_issue_id=division_issue_id,
        )

    def taken_over(self, run_id: int) -> Task:
        """🙋 다른 후보로 또 하기: this finished step's result as a step of another run. No work was done for it."""
        copy = replace(self, id=None, run_id=run_id, cost_usd=None, _new_logs=[])
        copy.log(LogKind.SYSTEM, f"실행 #{self.run_id}에서 가져온 결과예요. 이번에 다시 하지는 않았어요.")
        return copy

    @property
    def is_active(self) -> bool:
        return self.status in (TaskStatus.QUEUED, TaskStatus.RUNNING)

    def start(self) -> None:
        self._require(TaskStatus.QUEUED)
        self.status, self.started_at = TaskStatus.RUNNING, utcnow()

    def log(self, kind: LogKind, summary: str) -> LogEntry:
        entry = LogEntry(kind=kind, summary=summary, task_id=self.id)
        self._new_logs.append(entry)
        return entry

    def pull_new_logs(self) -> list[LogEntry]:
        """For the repository: log entries not stored yet."""
        logs, self._new_logs = self._new_logs, []
        return logs

    def complete(self, result: Optional[str], cost_usd: Optional[float]) -> None:
        self._require(TaskStatus.RUNNING)
        self._close(TaskStatus.DONE, result, cost_usd)

    def fail(self, reason: Optional[str], cost_usd: Optional[float] = None) -> None:
        self._require(TaskStatus.RUNNING)
        self._close(TaskStatus.FAILED, reason, cost_usd)

    def cancel(self) -> None:
        if not self.is_active:
            raise Conflict("취소할 수 있는 업무가 아니에요.")
        self._close(TaskStatus.CANCELLED, None, None)

    def _close(self, status: TaskStatus, result: Optional[str], cost: Optional[float]) -> None:
        self.status, self.result, self.cost_usd, self.finished_at = status, result, cost, utcnow()

    def _require(self, status: TaskStatus) -> None:
        if self.status is not status:
            raise Conflict(f"업무 상태가 '{self.status.value}'라서 할 수 없어요.")
