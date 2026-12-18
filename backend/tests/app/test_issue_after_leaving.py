"""Someone leaves between two of their tasks: their queued turn or plan task is deleted with no event.

Not reachable through the API on purpose (a working employee can't leave), so the use case is driven directly,
on real repositories, with the deletion done by hand."""

from __future__ import annotations

import asyncio
from dataclasses import replace
from pathlib import Path
from typing import Optional

from app.migrate import upgrade_db
from app.shared.events import EventBus
from app.shared.infrastructure.db import Database
from app.work.application.issues import AdvanceIssue
from app.work.domain.issue import Issue, IssueStatus, MeetingNote, NoteKind, Plan, Priority
from app.work.domain.ports import Member
from app.work.domain.task import Task, TaskKind
from app.work.infrastructure.issues import SqlIssueRepository
from app.work.infrastructure.repository import SqlTaskRepository

LEAD = Member(
    id=1,
    office_id=1,
    name="하나",
    role="팀장",
    persona="",
    model="haiku",
    permission_mode="default",
    session_id=None,
    is_lead=True,
)
TORI, MOMO = replace(LEAD, id=2, name="토리", is_lead=False), replace(LEAD, id=3, name="모모", is_lead=False)


class Staff:
    def __init__(self, *people: Member) -> None:
        self.people = {m.id: m for m in people}

    def find(self, employee_id: int) -> Optional[Member]:
        return self.people.get(employee_id)

    def members_of(self, office_id: int) -> list[Member]:
        return [m for m in self.people.values() if m.office_id == office_id]


class Queue:
    def __init__(self) -> None:
        self.submitted: list[tuple[int, int]] = []

    def submit(self, employee_id: int, task_id: int, fresh_session: bool = False) -> None:
        self.submitted.append((employee_id, task_id))

    def forget(self, employee_id: int) -> None:
        pass


def setup(tmp_path: Path, *people: Member):  # type: ignore[no-untyped-def]
    db = Database(tmp_path)
    upgrade_db(db.engine)
    issues, tasks, staff, queue = SqlIssueRepository(db), SqlTaskRepository(db), Staff(*people), Queue()
    return issues, tasks, staff, queue, AdvanceIssue(issues, tasks, staff, queue, EventBus())  # type: ignore[arg-type]


def finished(tasks: SqlTaskRepository, task: Task) -> None:
    task.start()
    task.complete("ok", None)
    tasks.save(task)


def test_a_vanished_opinion_turn_leaves_an_empty_seat_and_the_meeting_goes_on(tmp_path: Path):
    issues, tasks, staff, queue, advance = setup(tmp_path, LEAD, TORI, MOMO)
    i = issues.add(Issue.post(1, "이슈", "", Priority.NORMAL))
    i.start_meeting(LEAD.id, 1)
    i.invite([TORI.id, MOMO.id])
    issues.save(i)
    issues.add_note(MeetingNote.said(i.id, LEAD.id, NoteKind.OPEN, 0, "열게요", 1))  # type: ignore[arg-type]
    # 토리's turn was queued, then 토리 left: the turn is gone with no event
    del staff.people[TORI.id]
    asyncio.run(advance.after_leaving(1))
    notes = issues.notes(i.id)  # type: ignore[arg-type]
    assert [(n.speaker_id, n.text) for n in notes][1:] == [(TORI.id, "(자리에 없어요)")]
    assert [e for e, _ in queue.submitted] == [MOMO.id]  # the meeting went on with the next speaker
    assert issues.get(i.id).status is IssueStatus.MEETING  # type: ignore[union-attr]


def test_a_vanished_plan_task_is_skipped_and_the_lead_reports(tmp_path: Path):
    issues, tasks, staff, queue, advance = setup(tmp_path, LEAD, TORI, MOMO)
    i = issues.add(Issue.post(1, "이슈", "", Priority.NORMAL))
    i.start_meeting(LEAD.id, 1)
    raw = {"summary": "", "tasks": [{"assignee_id": 2, "prompt": "토리 일"}, {"assignee_id": 3, "prompt": "모모 일"}]}
    i.planned(Plan.parse(raw, {2, 3}))
    i.approve_plan()
    issues.save(i)
    done = tasks.add(Task.assign(1, TORI.id, "토리 일", TaskKind.ISSUE, issue_id=i.id, issue_step=i.plan_step(0)))
    finished(tasks, done)
    del staff.people[MOMO.id]  # 모모's queued task was deleted with them
    asyncio.run(advance.after_leaving(1))
    after = issues.get(i.id)  # type: ignore[arg-type]
    assert after is not None and after.status is IssueStatus.REPORTING
    assert queue.submitted == [(LEAD.id, queue.submitted[0][1])]


def test_a_vanished_lead_turn_fails_the_issue(tmp_path: Path):
    issues, tasks, staff, queue, advance = setup(tmp_path, LEAD, TORI)
    i = issues.add(Issue.post(1, "이슈", "", Priority.NORMAL))
    i.start_meeting(LEAD.id, 1)
    issues.save(i)
    del staff.people[LEAD.id]
    asyncio.run(advance.after_leaving(1))
    assert issues.get(i.id).status is IssueStatus.FAILED  # type: ignore[union-attr]
    assert queue.submitted == []


def test_issues_with_work_still_waiting_or_of_other_offices_are_left_alone(tmp_path: Path):
    issues, tasks, staff, queue, advance = setup(tmp_path, LEAD, TORI)
    i = issues.add(Issue.post(1, "이슈", "", Priority.NORMAL))
    i.start_meeting(LEAD.id, 1)
    issues.save(i)
    tasks.add(Task.assign(1, LEAD.id, "열기", TaskKind.MEETING_OPEN, issue_id=i.id, issue_step=1))
    other = issues.add(Issue.post(2, "남의 이슈", "", Priority.NORMAL))
    other.start_meeting(9, 1)
    issues.save(other)
    asyncio.run(advance.after_leaving(1))
    assert issues.get(i.id).status is IssueStatus.MEETING  # type: ignore[union-attr]
    assert issues.get(other.id).status is IssueStatus.MEETING  # type: ignore[union-attr]


def test_a_meeting_that_never_opened_fails_even_with_the_lead_here(tmp_path: Path):
    issues, tasks, staff, queue, advance = setup(tmp_path, LEAD, TORI)
    i = issues.add(Issue.post(1, "이슈", "", Priority.NORMAL))
    i.start_meeting(LEAD.id, 1)
    issues.save(i)  # its open turn is gone (no notes, nothing queued): don't jump to the plan
    asyncio.run(advance.after_leaving(1))
    assert issues.get(i.id).status is IssueStatus.FAILED  # type: ignore[union-attr]
    assert queue.submitted == []


def test_an_issue_closed_while_another_is_announced_gets_no_new_work(tmp_path: Path):
    from app.work.domain.events import TaskChanged

    issues, tasks, staff, queue, advance = setup(tmp_path, LEAD, TORI)
    raw = {"summary": "", "tasks": [{"assignee_id": 2, "prompt": "토리 일"}]}
    made = []
    for title in ("B", "A"):  # the board lists newest first: A is handled first, B after it
        i = issues.add(Issue.post(1, title, "", Priority.NORMAL))
        i.start_meeting(LEAD.id, 1)
        i.planned(Plan.parse(raw, {2}))
        i.approve_plan()
        issues.save(i)
        made.append(i)
    b, _ = made

    async def close_b(ev: TaskChanged) -> None:  # the owner presses 닫기 on B while A's new task is announced
        current = issues.get(b.id)  # type: ignore[arg-type]
        if current is not None and current.status is IssueStatus.IN_PROGRESS:
            current.close()
            issues.save(current)

    advance.bus.subscribe(TaskChanged, close_b)
    asyncio.run(advance.after_leaving(1))
    assert {t.prompt for t in tasks.list_by_issue(b.id)} == set()  # type: ignore[arg-type]
    assert issues.get(b.id).status is IssueStatus.CLOSED  # type: ignore[union-attr]


def test_queued_issue_work_of_someone_leaving_is_cancelled_and_the_plan_goes_on(tmp_path: Path):
    from app.work.application.use_cases import ClearEmployeeWork
    from app.work.infrastructure.approvals import SqlApprovalRepository

    issues, tasks, staff, queue, advance = setup(tmp_path, LEAD, TORI)
    i = issues.add(Issue.post(1, "이슈", "", Priority.NORMAL))
    i.start_meeting(LEAD.id, 1)
    i.planned(Plan.parse({"summary": "", "tasks": [{"assignee_id": 2, "prompt": "토리 일"}]}, {2}))
    i.approve_plan()
    issues.save(i)
    waiting = tasks.add(Task.assign(1, TORI.id, "토리 일", TaskKind.ISSUE, issue_id=i.id, issue_step=i.plan_step(0)))
    tasks.add(Task.assign(1, TORI.id, "개인 업무", TaskKind.ORDER))
    del staff.people[TORI.id]
    asyncio.run(ClearEmployeeWork(tasks, queue, SqlApprovalRepository(advance.issues.db))(TORI.id))  # type: ignore[arg-type, attr-defined]
    asyncio.run(advance.after_leaving(1))
    kept = tasks.get(waiting.id)  # type: ignore[arg-type]
    assert kept is not None and kept.status.value == "cancelled"  # the issue's record stays
    assert [t.prompt for t in tasks.list_by_employee(TORI.id, 10)] == ["토리 일"]  # their own work is gone
    assert issues.get(i.id).status is IssueStatus.REPORTING  # type: ignore[union-attr]
