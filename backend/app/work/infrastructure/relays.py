"""RelayRepository adapter: 🔗 relays in SQLite (steps as JSON)."""

from __future__ import annotations

import json
import logging
from collections.abc import Sequence
from datetime import datetime
from typing import Optional

from sqlmodel import Field, SQLModel, col, delete, select

from ...shared.domain import utcnow
from ...shared.infrastructure.db import Database
from ..domain.relay import Relay, RelayStatus, RelayStep

log = logging.getLogger(__name__)


class RelayRow(SQLModel, table=True):
    __tablename__ = "relay"

    id: Optional[int] = Field(default=None, primary_key=True)
    office_id: int = Field(index=True)
    title: str
    steps: str = "[]"  # JSON list of {"employee_id", "prompt"}
    confirm_each: bool = False
    status: str = Field(default="running", index=True)
    at: int = 0
    failure: Optional[str] = None
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


def _steps(raw: str) -> tuple[RelayStep, ...]:
    """Stored steps were checked when the relay started; read them back as they are."""
    return tuple(RelayStep(int(s["employee_id"]), str(s["prompt"])) for s in json.loads(raw))


def _relay(r: RelayRow) -> Relay:
    steps = _steps(r.steps)
    if not 0 <= r.at < len(steps):
        raise ValueError("step out of range")
    return Relay(
        id=r.id,
        office_id=r.office_id,
        title=r.title,
        steps=steps,
        confirm_each=r.confirm_each,
        status=RelayStatus(r.status),
        at=r.at,
        failure=r.failure,
        created_at=r.created_at,
        updated_at=r.updated_at,
    )


def _readable(rows: Sequence[RelayRow]) -> list[Relay]:
    """A row we can't read (hand-edited, from a newer version) is skipped, not a 500 for the whole list."""
    out = []
    for r in rows:
        try:
            out.append(_relay(r))
        except (ValueError, KeyError, TypeError):
            log.warning("relay %s has an unreadable row: skipped", r.id)
    return out


def _write(r: RelayRow, x: Relay) -> None:
    r.office_id, r.title, r.confirm_each, r.status, r.at = x.office_id, x.title, x.confirm_each, x.status.value, x.at
    r.steps = json.dumps([{"employee_id": s.employee_id, "prompt": s.prompt} for s in x.steps], ensure_ascii=False)
    r.failure, r.created_at, r.updated_at = x.failure, x.created_at, x.updated_at


class SqlRelayRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def add(self, relay: Relay) -> Relay:
        with self.db.session() as s:
            row = RelayRow(office_id=relay.office_id, title=relay.title)
            _write(row, relay)
            s.add(row)
            s.commit()
            relay.id = row.id
            return relay

    def get(self, relay_id: int) -> Optional[Relay]:
        with self.db.session() as s:
            row = s.get(RelayRow, relay_id)
            found = _readable([row]) if row else []
            return found[0] if found else None

    def save(self, relay: Relay, expect: Optional[RelayStatus] = None, at: Optional[int] = None) -> bool:
        with self.db.session() as s:
            row = s.get(RelayRow, relay.id)
            if row is None:
                return False
            if (expect is not None and row.status != expect.value) or (at is not None and row.at != at):
                return False
            _write(row, relay)
            s.add(row)
            s.commit()  # one process, one event loop, no await in here: the check and the write can't interleave
            return True

    def list_by_office(self, office_id: int, limit: int) -> list[Relay]:
        with self.db.session() as s:
            q = select(RelayRow).where(RelayRow.office_id == office_id).order_by(col(RelayRow.id).desc()).limit(limit)
            return _readable(s.exec(q).all())

    def list_by_status(self, *status: RelayStatus) -> list[Relay]:
        with self.db.session() as s:
            q = select(RelayRow).where(col(RelayRow.status).in_([x.value for x in status]))
            return _readable(s.exec(q).all())

    def delete_by_office(self, office_id: int) -> None:
        with self.db.session() as s:
            s.exec(delete(RelayRow).where(col(RelayRow.office_id) == office_id))  # type: ignore[call-overload]
            s.commit()
