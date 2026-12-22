"""Approval requests: SQL storage and the in-memory waiter that parks the asking CLI until a decision."""

from __future__ import annotations

import asyncio
from datetime import datetime
from typing import Optional

from sqlmodel import Field, SQLModel, col, delete, func, select, update

from ...shared.domain import utcnow
from ...shared.infrastructure.db import Database
from ..domain.approval import ApprovalRequest, ApprovalStatus


class ApprovalRow(SQLModel, table=True):
    __tablename__ = "approval"

    id: Optional[int] = Field(default=None, primary_key=True)
    task_id: int = Field(index=True)
    employee_id: int = Field(index=True)
    office_id: int = Field(index=True)
    tool: str
    summary: str
    detail: str
    rule: Optional[str] = None
    fingerprint: str
    status: str = Field(default="pending", index=True)
    created_at: datetime = Field(default_factory=utcnow)
    expires_at: datetime
    decided_at: Optional[datetime] = None
    plain: str = Field(default="", sa_column_kwargs={"server_default": ""})
    run_id: Optional[int] = Field(default=None, index=True)  # 🔑 a recipe step's request: its run …
    node_id: Optional[str] = None  # … and step
    step_name: str = Field(default="", sa_column_kwargs={"server_default": ""})  # "3. 토리" when asked


def _domain(r: ApprovalRow) -> ApprovalRequest:
    return ApprovalRequest(
        id=r.id,
        task_id=r.task_id,
        employee_id=r.employee_id,
        office_id=r.office_id,
        tool=r.tool,
        summary=r.summary,
        detail=r.detail,
        rule=r.rule,
        fingerprint=r.fingerprint,
        plain=r.plain or "",
        run_id=r.run_id,
        node_id=r.node_id,
        step_name=r.step_name or "",
        status=ApprovalStatus(r.status),
        created_at=r.created_at,
        expires_at=r.expires_at,
        decided_at=r.decided_at,
    )


_PENDING = ApprovalStatus.PENDING.value
_REFUSED = (ApprovalStatus.DENIED.value, ApprovalStatus.EXPIRED.value)


class SqlApprovalRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def add(self, a: ApprovalRequest) -> ApprovalRequest:
        with self.db.session() as s:
            row = ApprovalRow(
                task_id=a.task_id,
                employee_id=a.employee_id,
                office_id=a.office_id,
                tool=a.tool,
                summary=a.summary,
                detail=a.detail,
                rule=a.rule,
                fingerprint=a.fingerprint,
                plain=a.plain,
                run_id=a.run_id,
                node_id=a.node_id,
                step_name=a.step_name,
                status=a.status.value,
                created_at=a.created_at,
                expires_at=a.expires_at,
            )
            s.add(row)
            s.commit()
            a.id = row.id
            return a

    def get(self, approval_id: int) -> Optional[ApprovalRequest]:
        with self.db.session() as s:
            row = s.get(ApprovalRow, approval_id)
            return _domain(row) if row else None

    def close(self, a: ApprovalRequest) -> bool:
        # one conditional UPDATE: a decision and an expiry racing each other cannot both win
        with self.db.session() as s:
            result = s.exec(
                update(ApprovalRow)
                .where(col(ApprovalRow.id) == a.id, ApprovalRow.status == _PENDING)
                .values(status=a.status.value, decided_at=a.decided_at)
            )  # type: ignore[call-overload]
            s.commit()
            return bool(result.rowcount)

    def list_pending(self, office_id: Optional[int] = None) -> list[ApprovalRequest]:
        with self.db.session() as s:
            q = select(ApprovalRow).where(ApprovalRow.status == _PENDING)
            if office_id is not None:
                q = q.where(ApprovalRow.office_id == office_id)
            return [_domain(r) for r in s.exec(q.order_by(col(ApprovalRow.id))).all()]

    def list_pending_for_task(self, task_id: int) -> list[ApprovalRequest]:
        with self.db.session() as s:
            q = select(ApprovalRow).where(ApprovalRow.task_id == task_id, ApprovalRow.status == _PENDING)
            return [_domain(r) for r in s.exec(q).all()]

    def count_for_task(self, task_id: int) -> int:
        with self.db.session() as s:
            return s.exec(select(func.count()).select_from(ApprovalRow).where(ApprovalRow.task_id == task_id)).one()

    def refused_since(self, task_id: int, fingerprint: str, since: datetime) -> bool:
        with self.db.session() as s:
            q = select(ApprovalRow.id).where(
                ApprovalRow.task_id == task_id,
                ApprovalRow.fingerprint == fingerprint,
                col(ApprovalRow.status).in_(_REFUSED),
                col(ApprovalRow.decided_at) >= since,
            )
            return s.exec(q.limit(1)).first() is not None

    def list_for_runs(self, run_ids: list[int]) -> list[ApprovalRequest]:
        """🧪 every request asked by these runs' steps, oldest first."""
        if not run_ids:
            return []
        with self.db.session() as s:
            q = select(ApprovalRow).where(col(ApprovalRow.run_id).in_(run_ids)).order_by(col(ApprovalRow.id))
            return [_domain(r) for r in s.exec(q).all()]

    def delete_by_employee(self, employee_id: int) -> None:
        with self.db.session() as s:
            s.exec(delete(ApprovalRow).where(ApprovalRow.employee_id == employee_id))  # type: ignore[call-overload]
            s.commit()


class AsyncioApprovalWaiter:
    """One event per request, shared by everyone waiting on it (the agent may ask again while its first call is
    still waiting), and forgotten when the last of them leaves."""

    def __init__(self) -> None:
        self._events: dict[int, asyncio.Event] = {}
        self._waiting: dict[int, int] = {}

    def open(self, approval_id: int) -> None:
        self._events.setdefault(approval_id, asyncio.Event())
        self._waiting[approval_id] = self._waiting.get(approval_id, 0) + 1

    async def wait(self, approval_id: int, timeout_s: float) -> bool:
        event = self._events.setdefault(approval_id, asyncio.Event())
        try:
            await asyncio.wait_for(event.wait(), timeout=max(timeout_s, 0))
            return True
        except TimeoutError:
            return False

    def discard(self, approval_id: int) -> int:
        left = max(self._waiting.get(approval_id, 1) - 1, 0)
        if left > 0:
            self._waiting[approval_id] = left
            return left
        self._waiting.pop(approval_id, None)
        self._events.pop(approval_id, None)
        return 0

    def wake(self, approval_id: int) -> None:
        event = self._events.get(approval_id)
        if event is not None:
            event.set()
