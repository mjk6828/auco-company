"""IssueRepository adapter: issues and their meeting notes in SQLite."""

from __future__ import annotations

import json
import logging
from collections.abc import Sequence
from datetime import datetime
from typing import Optional

from sqlalchemy import Index
from sqlalchemy.exc import IntegrityError
from sqlmodel import Field, SQLModel, col, delete, select, update

from ...shared.domain import Conflict, DomainError, utcnow
from ...shared.infrastructure.db import Database
from ..domain.github import GitHubLink
from ..domain.issue import Handoff, Issue, IssueStatus, MeetingNote, NoteKind, Plan, PlanItem, Priority

log = logging.getLogger(__name__)


class IssueRow(SQLModel, table=True):
    __tablename__ = "issue"
    # 🐙 one board issue per GitHub issue in an office (NULLs, the owner's own issues, never collide)
    __table_args__ = (Index("ix_issue_github", "office_id", "gh_repo", "gh_number", unique=True),)

    id: Optional[int] = Field(default=None, primary_key=True)
    office_id: int = Field(index=True)
    title: str
    body: str = ""
    priority: str = "normal"
    status: str = Field(default="open", index=True)
    lead_id: Optional[int] = None
    rounds: int = 1
    meetings: int = 0
    attendees: str = "[]"  # JSON list of employee ids
    plan: Optional[str] = None  # JSON of Plan.to_dict()
    report: Optional[str] = None
    notes: str = "[]"  # JSON list of the owner's memos
    failure: Optional[str] = None
    gh_repo: Optional[str] = None
    gh_number: Optional[int] = None
    gh_state: Optional[str] = None
    gh_synced_at: Optional[datetime] = None
    gh_comment_url: Optional[str] = None
    gh_commented_at: Optional[datetime] = None
    parent_id: Optional[int] = Field(default=None, index=True)  # 🏢 division issue
    part_index: Optional[int] = None
    handoff: str = Field(default="[]", sa_column_kwargs={"server_default": "[]"})  # JSON list of {team, text}
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


class MeetingNoteRow(SQLModel, table=True):
    __tablename__ = "meeting_note"

    id: Optional[int] = Field(default=None, primary_key=True)
    issue_id: int = Field(index=True)
    meeting: int = 1
    speaker_id: int
    kind: str
    round: int = 0
    text: str
    created_at: datetime = Field(default_factory=utcnow)


def _plan(raw: Optional[str]) -> Optional[Plan]:
    """Stored plans were validated when made; read them back without re-checking who still works here."""
    if not raw:
        return None
    try:
        d = json.loads(raw)
        items = tuple(
            PlanItem(int(t["assignee_id"]), str(t["prompt"]), tuple(int(a) for a in t.get("after", [])))
            for t in d["tasks"]
        )
        return Plan(str(d.get("summary", "")), items)
    except (ValueError, KeyError, TypeError):
        return None


def _list(raw: str) -> list[str]:
    try:
        value = json.loads(raw or "[]")
    except json.JSONDecodeError:
        return []
    return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []


def _ids(raw: str) -> list[int]:
    try:
        value = json.loads(raw or "[]")
    except json.JSONDecodeError:
        return []
    return [v for v in value if isinstance(v, int)] if isinstance(value, list) else []


def _handoff(raw: str) -> list[Handoff]:
    try:
        value = json.loads(raw or "[]")
    except json.JSONDecodeError:
        return []
    if not isinstance(value, list):
        return []
    return [
        Handoff(str(v["team"]), str(v["text"])) for v in value if isinstance(v, dict) and "team" in v and "text" in v
    ]


def _issue(r: IssueRow) -> Issue:
    return Issue(
        id=r.id,
        office_id=r.office_id,
        title=r.title,
        body=r.body,
        priority=Priority(r.priority),
        status=IssueStatus(r.status),
        lead_id=r.lead_id,
        rounds=r.rounds,
        meetings=r.meetings,
        attendees=_ids(r.attendees),
        plan=_plan(r.plan),
        report=r.report,
        notes=_list(r.notes),
        failure=r.failure,
        github=GitHubLink(r.gh_repo, r.gh_number) if r.gh_repo and r.gh_number else None,
        gh_state=r.gh_state,
        gh_synced_at=r.gh_synced_at,
        gh_comment_url=r.gh_comment_url,
        gh_commented_at=r.gh_commented_at,
        parent_id=r.parent_id,
        part_index=r.part_index,
        handoff=_handoff(r.handoff),
        created_at=r.created_at,
        updated_at=r.updated_at,
    )


def _readable(rows: Sequence[IssueRow]) -> list[Issue]:
    """A row we can't read (hand-edited, from a newer version) is skipped, not a 500 for the whole board."""
    out = []
    for r in rows:
        try:
            out.append(_issue(r))
        except (ValueError, DomainError):  # DomainError: a hand-edited GitHub link that no longer checks out
            log.warning("issue %s has an unreadable row: skipped", r.id)
    return out


def _write(r: IssueRow, i: Issue) -> None:
    r.office_id, r.title, r.body, r.priority, r.status = i.office_id, i.title, i.body, i.priority.value, i.status.value
    r.lead_id, r.rounds, r.meetings, r.report, r.failure = i.lead_id, i.rounds, i.meetings, i.report, i.failure
    r.plan = json.dumps(i.plan.to_dict(), ensure_ascii=False) if i.plan else None
    r.notes = json.dumps(i.notes, ensure_ascii=False)
    r.attendees = json.dumps(i.attendees)
    r.gh_repo, r.gh_number = (i.github.repo, i.github.number) if i.github else (None, None)
    r.gh_state, r.gh_synced_at = i.gh_state, i.gh_synced_at
    r.gh_comment_url, r.gh_commented_at = i.gh_comment_url, i.gh_commented_at
    r.parent_id, r.part_index = i.parent_id, i.part_index
    r.handoff = json.dumps([{"team": h.team, "text": h.text} for h in i.handoff], ensure_ascii=False)
    r.created_at, r.updated_at = i.created_at, i.updated_at


def _note(r: MeetingNoteRow) -> MeetingNote:
    return MeetingNote(
        id=r.id,
        issue_id=r.issue_id,
        meeting=r.meeting,
        speaker_id=r.speaker_id,
        kind=NoteKind(r.kind),
        round=r.round,
        text=r.text,
        created_at=r.created_at,
    )


class SqlIssueRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def add(self, issue: Issue) -> Issue:
        with self.db.session() as s:
            row = IssueRow(office_id=issue.office_id, title=issue.title)
            _write(row, issue)
            s.add(row)
            try:
                s.commit()
            except IntegrityError:  # ix_issue_github: imported between the check and the write
                raise Conflict("이미 가져온 GitHub 이슈예요.") from None
            issue.id = row.id
            return issue

    def get(self, issue_id: int) -> Optional[Issue]:
        with self.db.session() as s:
            row = s.get(IssueRow, issue_id)
            return _issue(row) if row else None

    def save(self, issue: Issue, expect: Optional[IssueStatus] = None) -> bool:
        with self.db.session() as s:
            row = s.get(IssueRow, issue.id)
            if row is None or (expect is not None and row.status != expect.value):
                return False
            _write(row, issue)
            s.add(row)
            s.commit()  # one process, one event loop, no await in here: the check and the write can't interleave
            return True

    def list_by_office(self, office_id: int, status: Optional[IssueStatus] = None) -> list[Issue]:
        with self.db.session() as s:
            q = select(IssueRow).where(IssueRow.office_id == office_id)
            if status is not None:
                q = q.where(IssueRow.status == status.value)
            return _readable(s.exec(q.order_by(col(IssueRow.id).desc())).all())

    def list_by_status(self, status: IssueStatus) -> list[Issue]:
        with self.db.session() as s:
            return _readable(s.exec(select(IssueRow).where(IssueRow.status == status.value)).all())

    def list_by_parent(self, parent_id: int) -> list[Issue]:
        with self.db.session() as s:
            q = select(IssueRow).where(IssueRow.parent_id == parent_id).order_by(col(IssueRow.id))
            return _readable(s.exec(q).all())

    def detach_parts(self, parent_ids: list[int]) -> None:
        with self.db.session() as s:
            s.exec(
                update(IssueRow)  # type: ignore[call-overload]
                .where(col(IssueRow.parent_id).in_(parent_ids))
                .values(parent_id=None, part_index=None, handoff="[]")
            )
            s.commit()

    def github_numbers(self, office_id: int, repo: str) -> dict[int, int]:
        """🐙 GitHub issue number → board issue id, for what this office already imported from `repo`."""
        with self.db.session() as s:
            q = select(IssueRow.gh_number, IssueRow.id).where(IssueRow.office_id == office_id, IssueRow.gh_repo == repo)
            return {int(n): int(i) for n, i in s.exec(q).all() if n is not None and i is not None}

    def add_note(self, note: MeetingNote) -> MeetingNote:
        with self.db.session() as s:
            row = MeetingNoteRow(
                issue_id=note.issue_id,
                meeting=note.meeting,
                speaker_id=note.speaker_id,
                kind=note.kind.value,
                round=note.round,
                text=note.text,
                created_at=note.created_at,
            )
            s.add(row)
            s.commit()
            note.id = row.id
            return note

    def notes(self, issue_id: int, meeting: Optional[int] = None) -> list[MeetingNote]:
        with self.db.session() as s:
            q = select(MeetingNoteRow).where(MeetingNoteRow.issue_id == issue_id)
            if meeting is not None:
                q = q.where(MeetingNoteRow.meeting == meeting)
            return [_note(r) for r in s.exec(q.order_by(col(MeetingNoteRow.id))).all()]

    def delete_by_office(self, office_id: int) -> None:
        with self.db.session() as s:
            ids = list(s.exec(select(IssueRow.id).where(IssueRow.office_id == office_id)).all())
            if ids:
                s.exec(delete(MeetingNoteRow).where(col(MeetingNoteRow.issue_id).in_(ids)))  # type: ignore[call-overload]
                s.exec(delete(IssueRow).where(col(IssueRow.id).in_(ids)))  # type: ignore[call-overload]
            s.commit()
