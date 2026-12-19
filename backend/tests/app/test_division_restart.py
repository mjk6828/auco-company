"""🏢 After a restart (no browser yet): a division meeting that lost its turn fails; a running division issue whose
earlier team was ✅ done just before the stop starts the next team's part."""

from __future__ import annotations

import asyncio
from dataclasses import replace
from pathlib import Path
from typing import Optional

from app.migrate import upgrade_db
from app.shared.events import EventBus
from app.shared.infrastructure.db import Database
from app.work.application.divisions import STALLED, AdvanceDivision
from app.work.domain.division_issue import DivisionIssue, DivisionStatus, Part, Split
from app.work.domain.issue import Issue, IssueStatus
from app.work.domain.ports import DivisionInfo, Team, Workplace
from app.work.infrastructure.division_issues import SqlDivisionIssueRepository
from app.work.infrastructure.issues import SqlIssueRepository
from app.work.infrastructure.repository import SqlTaskRepository

from .test_issue_after_leaving import LEAD, Queue, Staff

B_LEAD = replace(LEAD, id=2, office_id=2, name="나리")


class Places:
    def find(self, office_id: int) -> Optional[Workplace]:
        return Workplace(office_id, f"{office_id}팀", "/w", True) if office_id in (1, 2) else None


class Divisions:
    def find(self, division_id: int) -> Optional[DivisionInfo]:
        return DivisionInfo(1, "본업", "🏢", 1, (Team(1, "1팀", ""), Team(2, "2팀", "화면 담당")))


def test_after_restart(tmp_path: Path):
    db = Database(tmp_path)
    upgrade_db(db.engine)
    repo, issues, tasks = SqlDivisionIssueRepository(db), SqlIssueRepository(db), SqlTaskRepository(db)
    started: list[int] = []

    async def start_team_issue(issue_id: int) -> None:
        started.append(issue_id)

    advance = AdvanceDivision(
        repo, issues, tasks, Staff(LEAD, B_LEAD), Places(), Divisions(), Queue(), EventBus(), start_team_issue
    )

    meeting = DivisionIssue.post(1, "회의 중", "", [], {1, 2})
    meeting.start_meeting(LEAD.id, 1)
    repo.add(meeting)  # its open turn was cut off: RecoverWork failed it, nothing waits any more

    running = DivisionIssue.post(1, "진행 중", "", [], {1, 2})
    running.start_meeting(LEAD.id, 1)
    running.split_made(Split("", (Part(1, "API", ""), Part(2, "화면", "", (0,)))))
    running.approve_split()
    repo.add(running)
    first = issues.add(Issue.part_of(1, running.id, 0, "API", "", running.priority, []))  # type: ignore[arg-type]
    running.part_started(0, first.id)  # type: ignore[arg-type]
    repo.save(running)
    first.status, first.report = IssueStatus.DONE, "API 다 했어요"  # ✅ done, then the server stopped
    issues.save(first)

    asyncio.run(advance.after_restart())
    got = repo.get(meeting.id)  # type: ignore[arg-type]
    assert (got.status, got.failure, got.failed_in) == (DivisionStatus.FAILED, STALLED, "meeting")
    now = repo.get(running.id)  # type: ignore[arg-type]
    assert now.part_issues[1] is not None and started == [now.part_issues[1]]
    second = issues.get(now.part_issues[1])  # type: ignore[arg-type]
    assert (second.office_id, second.parent_id, second.part_index) == (2, running.id, 1)
    assert [(h.team, h.text) for h in second.handoff] == [("1팀", "API 다 했어요")]
