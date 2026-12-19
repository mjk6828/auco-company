"""DivisionIssueRepository adapter: 🏢 division issues and their meeting notes in SQLite."""

from __future__ import annotations

import json
import logging
from collections.abc import Sequence
from datetime import datetime
from typing import Any, Optional

from sqlmodel import Field, SQLModel, col, delete, select

from ...shared.domain import utcnow
from ...shared.infrastructure.db import Database
from ..domain.division_issue import DivisionIssue, DivisionNote, DivisionStatus, Part, Split
from ..domain.issue import Priority

log = logging.getLogger(__name__)


class DivisionIssueRow(SQLModel, table=True):
    __tablename__ = "division_issue"
    __table_args__ = {"sqlite_autoincrement": True}  # a deleted id is never given again (team issues point at it)

    id: Optional[int] = Field(default=None, primary_key=True)
    division_id: int = Field(index=True)
    title: str
    body: str = ""
    priority: str = "normal"
    status: str = Field(default="open", index=True)
    office_ids: str = "[]"  # JSON list: the teams taking part
    head_id: Optional[int] = None
    head_office_id: Optional[int] = None
    meetings: int = 0
    collects: int = 0
    split: Optional[str] = None  # JSON of Split.to_dict()
    part_issues: str = "[]"  # JSON list: part index → team issue id (or null)
    skipped: str = "[]"
    forced: str = "[]"
    report: Optional[str] = None
    notes: str = "[]"
    failure: Optional[str] = None
    failed_in: Optional[str] = None
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


class DivisionNoteRow(SQLModel, table=True):
    __tablename__ = "division_note"

    id: Optional[int] = Field(default=None, primary_key=True)
    division_issue_id: int = Field(index=True)
    meeting: int = 1
    speaker_id: int
    office_id: int
    kind: str
    text: str
    created_at: datetime = Field(default_factory=utcnow)


def _json(raw: Optional[str], default: Any) -> Any:
    try:
        value = json.loads(raw or "null")
    except json.JSONDecodeError:
        return default
    return value if isinstance(value, type(default)) else default


def _ints(raw: str) -> list[int]:
    return [v for v in _json(raw, []) if isinstance(v, int) and not isinstance(v, bool)]


def _split(raw: Optional[str]) -> Optional[Split]:
    """Stored splits were checked when made; read them back as they are."""
    d = _json(raw, {})
    try:
        parts = tuple(
            Part(
                int(p["office_id"]), str(p["title"]), str(p.get("body", "")), tuple(int(a) for a in p.get("after", []))
            )
            for p in d["parts"]
        )
        return Split(str(d.get("summary", "")), parts)
    except (ValueError, KeyError, TypeError):
        return None


def _issue(r: DivisionIssueRow) -> DivisionIssue:
    split = _split(r.split)
    part_issues = [v if isinstance(v, int) else None for v in _json(r.part_issues, [])]
    return DivisionIssue(
        id=r.id,
        division_id=r.division_id,
        title=r.title,
        body=r.body,
        office_ids=_ints(r.office_ids),
        priority=Priority(r.priority),
        status=DivisionStatus(r.status),
        head_id=r.head_id,
        head_office_id=r.head_office_id,
        meetings=r.meetings,
        collects=r.collects,
        split=split,
        part_issues=part_issues,
        skipped=_ints(r.skipped),
        forced=_ints(r.forced),
        report=r.report,
        notes=[v for v in _json(r.notes, []) if isinstance(v, str)],
        failure=r.failure,
        failed_in=r.failed_in,
        created_at=r.created_at,
        updated_at=r.updated_at,
    )


def _readable(rows: Sequence[DivisionIssueRow]) -> list[DivisionIssue]:
    out = []
    for r in rows:
        try:
            out.append(_issue(r))
        except ValueError:
            log.warning("division issue %s has an unreadable row: skipped", r.id)
    return out


def _write(r: DivisionIssueRow, i: DivisionIssue) -> None:
    r.division_id, r.title, r.body, r.priority = i.division_id, i.title, i.body, i.priority.value
    r.status, r.office_ids = i.status.value, json.dumps(i.office_ids)
    r.head_id, r.head_office_id, r.meetings, r.collects = i.head_id, i.head_office_id, i.meetings, i.collects
    r.split = json.dumps(i.split.to_dict(), ensure_ascii=False) if i.split else None
    r.part_issues, r.skipped, r.forced = json.dumps(i.part_issues), json.dumps(i.skipped), json.dumps(i.forced)
    r.report, r.notes = i.report, json.dumps(i.notes, ensure_ascii=False)
    r.failure, r.failed_in = i.failure, i.failed_in
    r.created_at, r.updated_at = i.created_at, i.updated_at


def _note(r: DivisionNoteRow) -> DivisionNote:
    return DivisionNote(
        id=r.id,
        division_issue_id=r.division_issue_id,
        meeting=r.meeting,
        speaker_id=r.speaker_id,
        office_id=r.office_id,
        kind=r.kind,
        text=r.text,
        created_at=r.created_at,
    )


class SqlDivisionIssueRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def add(self, issue: DivisionIssue) -> DivisionIssue:
        with self.db.session() as s:
            row = DivisionIssueRow(division_id=issue.division_id, title=issue.title)
            _write(row, issue)
            s.add(row)
            s.commit()
            issue.id = row.id
            return issue

    def get(self, issue_id: int) -> Optional[DivisionIssue]:
        with self.db.session() as s:
            row = s.get(DivisionIssueRow, issue_id)
            if row is None:
                return None
            found = _readable([row])
            return found[0] if found else None

    def save(self, issue: DivisionIssue, expect: Optional[DivisionStatus] = None) -> bool:
        with self.db.session() as s:
            row = s.get(DivisionIssueRow, issue.id)
            if row is None or (expect is not None and row.status != expect.value):
                return False
            _write(row, issue)
            s.add(row)
            s.commit()  # one event loop, no await in here: the check and the write can't interleave
            return True

    def list_by_division(self, division_id: int) -> list[DivisionIssue]:
        with self.db.session() as s:
            q = select(DivisionIssueRow).where(DivisionIssueRow.division_id == division_id)
            return _readable(s.exec(q.order_by(col(DivisionIssueRow.id).desc())).all())

    def list_by_status(self, status: DivisionStatus) -> list[DivisionIssue]:
        with self.db.session() as s:
            return _readable(s.exec(select(DivisionIssueRow).where(DivisionIssueRow.status == status.value)).all())

    def add_note(self, note: DivisionNote) -> DivisionNote:
        with self.db.session() as s:
            row = DivisionNoteRow(
                division_issue_id=note.division_issue_id,
                meeting=note.meeting,
                speaker_id=note.speaker_id,
                office_id=note.office_id,
                kind=note.kind,
                text=note.text,
                created_at=note.created_at,
            )
            s.add(row)
            s.commit()
            note.id = row.id
            return note

    def notes(self, issue_id: int, meeting: Optional[int] = None) -> list[DivisionNote]:
        with self.db.session() as s:
            q = select(DivisionNoteRow).where(DivisionNoteRow.division_issue_id == issue_id)
            if meeting is not None:
                q = q.where(DivisionNoteRow.meeting == meeting)
            return [_note(r) for r in s.exec(q.order_by(col(DivisionNoteRow.id))).all()]

    def delete_by_division(self, division_id: int) -> list[int]:
        with self.db.session() as s:
            ids = [
                i for i in s.exec(select(DivisionIssueRow.id).where(DivisionIssueRow.division_id == division_id)) if i
            ]
            if ids:
                s.exec(delete(DivisionNoteRow).where(col(DivisionNoteRow.division_issue_id).in_(ids)))  # type: ignore[call-overload]
                s.exec(delete(DivisionIssueRow).where(col(DivisionIssueRow.id).in_(ids)))  # type: ignore[call-overload]
            s.commit()
            return ids
