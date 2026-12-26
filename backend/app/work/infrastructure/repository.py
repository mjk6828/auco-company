from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlmodel import Field, Session, SQLModel, col, delete, select

from ...shared.domain import utcnow
from ...shared.infrastructure.db import Database
from ..domain.task import REPORT_KINDS, REPORTED_STATUSES, LogEntry, LogKind, Task, TaskKind, TaskStatus


class TaskRow(SQLModel, table=True):
    __tablename__ = "task"

    id: Optional[int] = Field(default=None, primary_key=True)
    office_id: int = Field(index=True)
    employee_id: int = Field(index=True)
    prompt: str
    kind: str = "order"
    status: str = "queued"
    result: Optional[str] = None
    cost_usd: Optional[float] = None
    issue_id: Optional[int] = Field(default=None, index=True)
    issue_step: Optional[int] = None
    run_id: Optional[int] = Field(default=None, index=True)
    node_id: Optional[str] = None
    division_issue_id: Optional[int] = Field(default=None, index=True)
    created_at: datetime = Field(default_factory=utcnow)
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None


class TaskEventRow(SQLModel, table=True):
    __tablename__ = "taskevent"

    id: Optional[int] = Field(default=None, primary_key=True)
    task_id: int = Field(index=True)
    kind: str
    summary: str
    created_at: datetime = Field(default_factory=utcnow)


def _task(r: TaskRow) -> Task:
    return Task(
        id=r.id,
        office_id=r.office_id,
        employee_id=r.employee_id,
        prompt=r.prompt,
        kind=TaskKind(r.kind),
        status=TaskStatus(r.status),
        result=r.result,
        cost_usd=r.cost_usd,
        issue_id=r.issue_id,
        issue_step=r.issue_step,
        run_id=r.run_id,
        node_id=r.node_id,
        division_issue_id=r.division_issue_id,
        created_at=r.created_at,
        started_at=r.started_at,
        finished_at=r.finished_at,
    )


def _entry(r: TaskEventRow) -> LogEntry:
    return LogEntry(id=r.id, task_id=r.task_id, kind=LogKind(r.kind), summary=r.summary, created_at=r.created_at)


class SqlTaskRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def get(self, task_id: int) -> Optional[Task]:
        with self.db.session() as s:
            r = s.get(TaskRow, task_id)
            return _task(r) if r else None

    def add(self, task: Task) -> Task:
        with self.db.session() as s:
            r = TaskRow(
                office_id=task.office_id,
                employee_id=task.employee_id,
                prompt=task.prompt,
                kind=task.kind.value,
                issue_id=task.issue_id,
                issue_step=task.issue_step,
                run_id=task.run_id,
                node_id=task.node_id,
                division_issue_id=task.division_issue_id,
                created_at=task.created_at,
                status=task.status.value,
                result=task.result,
                cost_usd=task.cost_usd,
                started_at=task.started_at,
                finished_at=task.finished_at,
            )
            s.add(r)
            s.commit()
            task.id = r.id
            return task

    def save(self, task: Task) -> list[LogEntry]:
        with self.db.session() as s:
            r = s.get(TaskRow, task.id)
            if r is None:
                return []
            r.status, r.result, r.cost_usd = task.status.value, task.result, task.cost_usd
            r.started_at, r.finished_at = task.started_at, task.finished_at
            s.add(r)
            entries = task.pull_new_logs()
            rows = [
                TaskEventRow(task_id=r.id, kind=e.kind.value, summary=e.summary, created_at=e.created_at)  # type: ignore[arg-type]
                for e in entries
            ]
            s.add_all(rows)
            s.commit()
            for e, row in zip(entries, rows, strict=True):
                e.id, e.task_id = row.id, row.task_id
            return entries

    def list_by_employee(self, employee_id: int, limit: int) -> list[Task]:
        with self.db.session() as s:
            q = select(TaskRow).where(TaskRow.employee_id == employee_id).order_by(col(TaskRow.id).desc()).limit(limit)
            return [_task(r) for r in s.exec(q).all()]

    def list_active(self, employee_id: int) -> list[Task]:
        active = (TaskStatus.QUEUED.value, TaskStatus.RUNNING.value)
        with self.db.session() as s:
            q = (
                select(TaskRow)
                .where(TaskRow.employee_id == employee_id, col(TaskRow.status).in_(active))
                .order_by(col(TaskRow.id))
            )
            return [_task(r) for r in s.exec(q).all()]

    def list_by_issue(self, issue_id: int) -> list[Task]:
        with self.db.session() as s:
            q = select(TaskRow).where(TaskRow.issue_id == issue_id).order_by(col(TaskRow.id))
            return [_task(r) for r in s.exec(q).all()]

    def list_by_division_issue(self, division_issue_id: int) -> list[Task]:
        with self.db.session() as s:
            q = select(TaskRow).where(TaskRow.division_issue_id == division_issue_id).order_by(col(TaskRow.id))
            return [_task(r) for r in s.exec(q).all()]

    def delete_division_work(self, division_issue_ids: list[int]) -> None:
        with self.db.session() as s:
            q = select(TaskRow.id).where(col(TaskRow.division_issue_id).in_(division_issue_ids))
            self._delete(s, list(s.exec(q).all()))

    def list_by_run(self, run_id: int) -> list[Task]:
        with self.db.session() as s:
            q = select(TaskRow).where(TaskRow.run_id == run_id).order_by(col(TaskRow.id))
            return [_task(r) for r in s.exec(q).all()]

    def results_of_runs(self, run_ids: list[int]) -> dict[tuple[int, str], str]:
        with self.db.session() as s:
            q = (
                select(TaskRow.run_id, TaskRow.node_id, TaskRow.result)
                .where(col(TaskRow.run_id).in_(run_ids), col(TaskRow.node_id).is_not(None))
                .order_by(col(TaskRow.id))
            )
            return {(run, node): result or "" for run, node, result in s.exec(q).all()}  # type: ignore[misc]

    def list_reports(self, office_id: int, limit: int) -> list[Task]:
        with self.db.session() as s:
            q = (
                select(TaskRow)
                .where(
                    TaskRow.office_id == office_id,
                    col(TaskRow.status).in_([x.value for x in REPORTED_STATUSES]),
                    col(TaskRow.kind).in_([k.value for k in REPORT_KINDS]),
                )
                .order_by(col(TaskRow.id).desc())
                .limit(limit)
            )
            return [_task(r) for r in s.exec(q).all()]

    def list_by_status(self, status: TaskStatus) -> list[Task]:
        with self.db.session() as s:
            return [_task(r) for r in s.exec(select(TaskRow).where(TaskRow.status == status.value)).all()]

    def logs(self, task_id: int) -> list[LogEntry]:
        with self.db.session() as s:
            q = select(TaskEventRow).where(TaskEventRow.task_id == task_id).order_by(col(TaskEventRow.id))
            return [_entry(r) for r in s.exec(q).all()]

    def append_log(self, task_id: int, kind: LogKind, summary: str) -> LogEntry:
        with self.db.session() as s:
            row = TaskEventRow(task_id=task_id, kind=kind.value, summary=summary)
            s.add(row)
            s.commit()
            return _entry(row)

    def delete_by_employee(self, employee_id: int) -> None:
        """Their own work goes; issue and workflow work stays (the record of who did what)."""
        with self.db.session() as s:
            q = select(TaskRow.id).where(
                TaskRow.employee_id == employee_id,
                col(TaskRow.issue_id).is_(None),
                col(TaskRow.run_id).is_(None),
                col(TaskRow.division_issue_id).is_(None),
            )
            self._delete(s, list(s.exec(q).all()))

    def delete_run_work(self, office_id: int) -> None:
        with self.db.session() as s:
            q = select(TaskRow.id).where(TaskRow.office_id == office_id, col(TaskRow.run_id).is_not(None))
            self._delete(s, list(s.exec(q).all()))

    def delete_issue_work(self, office_id: int) -> None:
        with self.db.session() as s:
            q = select(TaskRow.id).where(TaskRow.office_id == office_id, col(TaskRow.issue_id).is_not(None))
            self._delete(s, list(s.exec(q).all()))

    @staticmethod
    def _delete(s: Session, ids: list[Optional[int]]) -> None:
        if ids:
            s.exec(delete(TaskEventRow).where(col(TaskEventRow.task_id).in_(ids)))  # type: ignore[call-overload]
            s.exec(delete(TaskRow).where(col(TaskRow.id).in_(ids)))  # type: ignore[call-overload]
        s.commit()
