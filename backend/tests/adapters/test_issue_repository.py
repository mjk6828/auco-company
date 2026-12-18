"""The issue repository on a real (throwaway) SQLite file."""

from __future__ import annotations

from pathlib import Path

from sqlmodel import Session

from app.migrate import upgrade_db
from app.shared.infrastructure.db import Database
from app.work.domain.issue import Issue, IssueStatus, MeetingNote, NoteKind, Plan, Priority
from app.work.infrastructure.issues import IssueRow, SqlIssueRepository


def repo(tmp_path: Path) -> tuple[Database, SqlIssueRepository]:
    db = Database(tmp_path)
    upgrade_db(db.engine)
    return db, SqlIssueRepository(db)


def test_plan_attendees_and_notes_survive_a_round_trip(tmp_path: Path):
    _, r = repo(tmp_path)
    i = r.add(Issue.post(1, "제목", "본문", Priority.HIGH))
    i.start_meeting(7, 2)
    i.invite([3, 4])
    assert r.save(i, expect=IssueStatus.OPEN)
    plan = Plan.parse({"summary": "요약", "tasks": [{"assignee_id": 3, "prompt": "일", "after": []}]}, {3})
    i.planned(plan)
    r.save(i)
    i.rethink(7, "메모")
    r.save(i)
    i.planned(plan)
    r.save(i)
    back = r.get(i.id)  # type: ignore[arg-type]
    assert back is not None
    assert (back.plan, back.attendees, back.notes, back.meetings, back.rounds) == (plan, [], ["메모"], 2, 2)
    r.add_note(MeetingNote.said(i.id, 7, NoteKind.OPEN, 0, "첫 회의", 1))  # type: ignore[arg-type]
    r.add_note(MeetingNote.said(i.id, 3, NoteKind.OPINION, 1, "의견", 2))  # type: ignore[arg-type]
    assert [n.text for n in r.notes(i.id)] == ["첫 회의", "의견"]  # type: ignore[arg-type]
    assert [n.text for n in r.notes(i.id, 2)] == ["의견"]  # type: ignore[arg-type]
    assert [x.id for x in r.list_by_status(IssueStatus.PLANNED)] == [i.id]


def test_save_with_an_expected_status_refuses_when_it_moved(tmp_path: Path):
    _, r = repo(tmp_path)
    i = r.add(Issue.post(1, "제목", ""))
    stale = r.get(i.id)  # type: ignore[arg-type]
    i.close()
    r.save(i)
    assert stale is not None
    stale.start_meeting(7, 1)
    assert r.save(stale, expect=IssueStatus.OPEN) is False
    assert r.get(i.id).status is IssueStatus.CLOSED  # type: ignore[union-attr]


def test_deleting_an_office_board_takes_the_minutes_too(tmp_path: Path):
    db, r = repo(tmp_path)
    i = r.add(Issue.post(1, "A", ""))
    keep = r.add(Issue.post(2, "B", ""))
    r.add_note(MeetingNote.said(i.id, 7, NoteKind.OPEN, 0, "회의", 1))  # type: ignore[arg-type]
    r.add_note(MeetingNote.said(keep.id, 7, NoteKind.OPEN, 0, "남음", 1))  # type: ignore[arg-type]
    r.delete_by_office(1)
    assert r.get(i.id) is None and r.notes(i.id) == []  # type: ignore[arg-type]
    assert [n.text for n in r.notes(keep.id)] == ["남음"]  # type: ignore[arg-type]


def test_an_unreadable_row_is_skipped_not_a_500(tmp_path: Path):
    db, r = repo(tmp_path)
    good = r.add(Issue.post(1, "좋음", ""))
    bad = r.add(Issue.post(1, "나쁨", ""))
    with Session(db.engine) as s:
        row = s.get(IssueRow, bad.id)
        assert row is not None
        row.status = "someday"
        s.add(row)
        s.commit()
    assert [i.id for i in r.list_by_office(1)] == [good.id]
