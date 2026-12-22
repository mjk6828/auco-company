"""💰 usage records: one SQL row per claude process (numbers, ids and the model's name only)."""

from __future__ import annotations

import json
import os
import threading
from datetime import datetime
from pathlib import Path
from typing import Optional

from sqlmodel import Field, SQLModel, col, delete, select

from ...shared.domain import Unavailable, utcnow
from ...shared.infrastructure.db import Database
from ..domain.usage import UsageKind, UsageNumbers, UsageRecord, UsageTag, money

ALERT_FILE = "usage-alert.json"
CANT_SAVE = "알림 설정을 저장하지 못했어요. 데이터 폴더를 확인해 주세요."


class UsageRow(SQLModel, table=True):
    __tablename__ = "usage"

    id: Optional[int] = Field(default=None, primary_key=True)
    at: datetime = Field(default_factory=utcnow, index=True)
    kind: str
    office_id: Optional[int] = Field(default=None, index=True)
    employee_id: Optional[int] = None
    task_id: Optional[int] = Field(default=None, index=True)
    run_id: Optional[int] = Field(default=None, index=True)
    workflow_id: Optional[int] = None
    issue_id: Optional[int] = None
    division_issue_id: Optional[int] = None
    model: Optional[str] = None
    input_tokens: Optional[int] = None
    output_tokens: Optional[int] = None
    cache_read_tokens: Optional[int] = None
    cache_write_tokens: Optional[int] = None
    cost_usd: Optional[float] = None
    duration_ms: Optional[int] = None
    turns: Optional[int] = None
    exact: bool = True


def _domain(r: UsageRow) -> UsageRecord:
    return UsageRecord(
        tag=UsageTag(
            kind=UsageKind(r.kind),
            office_id=r.office_id,
            employee_id=r.employee_id,
            task_id=r.task_id,
            run_id=r.run_id,
            workflow_id=r.workflow_id,
            issue_id=r.issue_id,
            division_issue_id=r.division_issue_id,
        ),
        numbers=UsageNumbers(
            model=r.model,
            input_tokens=r.input_tokens,
            output_tokens=r.output_tokens,
            cache_read_tokens=r.cache_read_tokens,
            cache_write_tokens=r.cache_write_tokens,
            cost_usd=r.cost_usd,
            duration_ms=r.duration_ms,
            turns=r.turns,
            exact=r.exact,
        ),
        at=r.at,
        id=r.id,
    )


class SqlUsageLog:
    def __init__(self, db: Database) -> None:
        self.db = db

    def add(self, record: UsageRecord) -> UsageRecord:
        t, n = record.tag, record.numbers
        with self.db.session() as s:
            row = UsageRow(
                at=record.at,
                kind=t.kind.value,
                office_id=t.office_id,
                employee_id=t.employee_id,
                task_id=t.task_id,
                run_id=t.run_id,
                workflow_id=t.workflow_id,
                issue_id=t.issue_id,
                division_issue_id=t.division_issue_id,
                model=n.model,
                input_tokens=n.input_tokens,
                output_tokens=n.output_tokens,
                cache_read_tokens=n.cache_read_tokens,
                cache_write_tokens=n.cache_write_tokens,
                cost_usd=n.cost_usd,
                duration_ms=n.duration_ms,
                turns=n.turns,
                exact=n.exact,
            )
            s.add(row)
            s.commit()
            record.id = row.id
            return record

    def all(self) -> list[UsageRecord]:
        """Every record, oldest first (tests and small reads)."""
        with self.db.session() as s:
            return [_domain(r) for r in s.exec(select(UsageRow).order_by(col(UsageRow.id))).all()]

    def between(self, start: datetime, end: datetime, office_id: Optional[int] = None) -> list[UsageRecord]:
        """Records with start <= at < end (of one office, or all), oldest first."""
        with self.db.session() as s:
            q = select(UsageRow).where(col(UsageRow.at) >= start, col(UsageRow.at) < end)
            if office_id is not None:
                q = q.where(UsageRow.office_id == office_id)
            return [_domain(r) for r in s.exec(q.order_by(col(UsageRow.id))).all()]

    def for_runs(self, run_ids: list[int]) -> list[UsageRecord]:
        if not run_ids:
            return []
        with self.db.session() as s:
            q = select(UsageRow).where(col(UsageRow.run_id).in_(run_ids)).order_by(col(UsageRow.id))
            return [_domain(r) for r in s.exec(q).all()]

    def delete_by_office(self, office_id: int) -> None:
        with self.db.session() as s:
            s.exec(delete(UsageRow).where(UsageRow.office_id == office_id))  # type: ignore[call-overload]
            s.commit()


class FileUsageAlert:
    """💰 the daily alert setting: one small JSON file in the data folder (written whole, then moved in place)."""

    def __init__(self, data_dir: Path) -> None:
        self.path = Path(data_dir) / ALERT_FILE
        self._lock = threading.Lock()  # routes run in a thread pool: one write at a time

    def get(self) -> Optional[float]:
        try:
            value = json.loads(self.path.read_text("utf-8")).get("daily_usd")
        except (OSError, ValueError, AttributeError):
            return None
        usd = money(value)
        return usd if usd is not None and usd >= 0.01 else None  # broken, zero or tiny: "off"

    def set(self, daily_usd: Optional[float]) -> None:
        with self._lock:
            tmp = self.path.with_name(f".{ALERT_FILE}.{os.getpid()}.tmp")
            try:
                tmp.write_text(json.dumps({"daily_usd": daily_usd}), "utf-8")
                os.replace(tmp, self.path)
            except OSError as e:
                tmp.unlink(missing_ok=True)
                raise Unavailable(CANT_SAVE) from e
