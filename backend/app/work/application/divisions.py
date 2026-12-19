"""🏢 Division issue use cases: the division's board, its meeting (the head and the other teams' leads, no tools),
the owner-checked split into team issues (in order: a later team starts once the earlier teams' issues are ✅
done), and the head's report. See docs/specs/2026-12-19-division.md.

Each team's share is a normal issue (its own meeting, plan, work and report: issues.py). This module only makes
those issues, starts them, and watches them end."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Optional

from ...shared.domain import Conflict, DomainError, Invalid, NotFound, iso
from ...shared.events import EventBus
from ..domain import meeting_brief as brief
from ..domain.division_issue import (
    MAX_TEAMS,
    DivisionIssue,
    DivisionNote,
    DivisionStatus,
    PartState,
    Split,
    part_states,
)
from ..domain.events import DivisionIssueChanged, DivisionNoted, IssueChanged, TaskChanged
from ..domain.issue import Handoff, Issue, IssueStatus, Priority
from ..domain.ports import (
    DivisionDirectory,
    DivisionInfo,
    DivisionIssueRepository,
    IssueRepository,
    Member,
    MemberDirectory,
    TaskQueue,
    TaskRepository,
    WorkplaceDirectory,
)
from ..domain.task import Task, TaskKind, TaskStatus
from .use_cases import CancelTask

log = logging.getLogger(__name__)

CANCEL_TRIES = 30
STALLED = "진행하던 차례가 사라져 멈췄어요(서버 재시작이나 직원 퇴사). 다시 해 주세요."
NO_DIVISION = "본부를 찾을 수 없어요."
NO_HEAD = "본부장 팀을 먼저 정해 주세요(로비의 ✏️ 본부 설정)."
NO_HEAD_LEAD = "본부장 팀에 👑 팀장이 없어요. 그 팀의 팀장을 먼저 정해 주세요."


# ---------- read models ----------


@dataclass(frozen=True)
class PartView:
    index: int
    office_id: int
    team: str
    title: str
    body: str
    after: list[int]
    state: str  # PartState
    issue_id: Optional[int]
    issue_status: Optional[str]  # the team issue's own status (or "gone")


@dataclass(frozen=True)
class DivisionIssueView:
    id: int
    division_id: int
    title: str
    body: str
    priority: str
    office_ids: list[int]
    status: str
    head_id: Optional[int]
    head_office_id: Optional[int]
    split_summary: Optional[str]
    split_key: Optional[str]
    parts: list[PartView]
    report: Optional[str]
    notes: list[str]
    failure: Optional[str]
    failed_in: Optional[str]
    created_at: Optional[str]
    updated_at: Optional[str]


@dataclass(frozen=True)
class DivisionNoteView:
    id: int
    division_issue_id: int
    meeting: int
    speaker_id: int
    office_id: int
    kind: str
    text: str
    created_at: Optional[str]


@dataclass(frozen=True)
class DivisionIssueDetail:
    issue: DivisionIssueView
    notes: list[DivisionNoteView]


def note_view(n: DivisionNote) -> DivisionNoteView:
    return DivisionNoteView(
        id=n.id or 0,
        division_issue_id=n.division_issue_id,
        meeting=n.meeting,
        speaker_id=n.speaker_id,
        office_id=n.office_id,
        kind=n.kind,
        text=n.text,
        created_at=iso(n.created_at),
    )


def _team_issues(issues: IssueRepository, d: DivisionIssue) -> dict[int, Issue]:
    """The team issues this division issue made (by its own record of them, not only their parent_id)."""
    own = {i for i in d.part_issues if i is not None}
    return {i.id: i for i in issues.list_by_parent(d.id) if i.id in own}  # type: ignore[arg-type]


def _issue_states(d: DivisionIssue, team: dict[int, Issue]) -> list[Optional[str]]:
    """Part index → its team issue's status: None (not made yet) or "gone" (made, then its office closed)."""
    return [None if i is None else team[i].status.value if i in team else "gone" for i in d.part_issues]


def _states(d: DivisionIssue, team: dict[int, Issue]) -> list[PartState]:
    if d.split is None or d.status in (DivisionStatus.OPEN, DivisionStatus.MEETING, DivisionStatus.SPLIT_READY):
        return []
    return part_states(d.split, _issue_states(d, team), set(d.skipped), set(d.forced))


class Reader:
    """Views need the parts' team issues and the teams' names."""

    def __init__(self, issues: IssueRepository, workplaces: WorkplaceDirectory) -> None:
        self.issues, self.workplaces = issues, workplaces

    def team_name(self, office_id: int) -> str:
        place = self.workplaces.find(office_id)
        return place.name if place else "(닫힌 팀)"

    def view(self, d: DivisionIssue) -> DivisionIssueView:
        team = _team_issues(self.issues, d)
        states = _states(d, team)
        parts = []
        for i, p in enumerate(d.split.parts if d.split else ()):
            issue_id = d.part_issues[i] if i < len(d.part_issues) else None
            made = team.get(issue_id) if issue_id is not None else None
            parts.append(
                PartView(
                    index=i,
                    office_id=p.office_id,
                    team=self.team_name(p.office_id),
                    title=p.title,
                    body=p.body,
                    after=list(p.after),
                    state=states[i].value if i < len(states) else "proposed",
                    issue_id=issue_id,
                    issue_status=made.status.value if made else ("gone" if issue_id is not None else None),
                )
            )
        return DivisionIssueView(
            id=d.id or 0,
            division_id=d.division_id,
            title=d.title,
            body=d.body,
            priority=d.priority.value,
            office_ids=list(d.office_ids),
            status=d.status.value,
            head_id=d.head_id,
            head_office_id=d.head_office_id,
            split_summary=d.split.summary if d.split else None,
            split_key=d.split.key if d.split else None,
            parts=parts,
            report=d.report,
            notes=list(d.notes),
            failure=d.failure,
            failed_in=d.failed_in,
            created_at=iso(d.created_at),
            updated_at=iso(d.updated_at),
        )


def _load(repo: DivisionIssueRepository, issue_id: int) -> DivisionIssue:
    d = repo.get(issue_id)
    if d is None:
        raise NotFound("본부 이슈를 찾을 수 없어요.")
    return d


def _division(divisions: DivisionDirectory, division_id: int) -> DivisionInfo:
    info = divisions.find(division_id)
    if info is None:
        raise NotFound(NO_DIVISION)
    return info


# ---------- the board ----------


class PostDivisionIssue:
    """📋 본부 이슈 등록 (nothing starts yet)."""

    def __init__(
        self, repo: DivisionIssueRepository, divisions: DivisionDirectory, reader: Reader, bus: EventBus
    ) -> None:
        self.repo, self.divisions, self.reader, self.bus = repo, divisions, reader, bus

    async def __call__(
        self,
        division_id: int,
        title: str,
        body: str = "",
        priority: str = "normal",
        office_ids: list[int] | None = None,
    ) -> DivisionIssueView:
        info = _division(self.divisions, division_id)
        teams = {t.office_id for t in info.teams}
        d = DivisionIssue.post(division_id, title, body, office_ids or [], teams, Priority.parse(priority))
        self.repo.add(d)
        await self.bus.publish(DivisionIssueChanged(division_id=division_id, issue_id=d.id))  # type: ignore[arg-type]
        return self.reader.view(d)


class ListDivisionIssues:
    def __init__(self, repo: DivisionIssueRepository, divisions: DivisionDirectory, reader: Reader) -> None:
        self.repo, self.divisions, self.reader = repo, divisions, reader

    def __call__(self, division_id: int) -> list[DivisionIssueView]:
        _division(self.divisions, division_id)
        return [self.reader.view(d) for d in self.repo.list_by_division(division_id)]


class GetDivisionIssue:
    def __init__(self, repo: DivisionIssueRepository, reader: Reader) -> None:
        self.repo, self.reader = repo, reader

    def __call__(self, issue_id: int) -> DivisionIssueDetail:
        d = _load(self.repo, issue_id)
        return DivisionIssueDetail(self.reader.view(d), [note_view(n) for n in self.repo.notes(issue_id)])

    def find(self, issue_id: int) -> Optional[DivisionIssueView]:
        d = self.repo.get(issue_id)
        return self.reader.view(d) if d else None


# ---------- the flow ----------


@dataclass
class _Changes:
    """What one step wrote, announced after every write is done (no await in between: see issues._Changes)."""

    issue: Optional[DivisionIssue] = None
    notes: list[DivisionNote] = field(default_factory=list)
    tasks: list[Task] = field(default_factory=list)
    made: list[Issue] = field(default_factory=list)  # team issues made in this step: start their meetings


StartTeamIssue = Callable[[int], Awaitable[object]]  # issues.StartIssue: the team lead opens the team's meeting


class _Division:
    """Shared steps of a division issue."""

    def __init__(  # noqa: PLR0913
        self,
        repo: DivisionIssueRepository,
        issues: IssueRepository,
        tasks: TaskRepository,
        members: MemberDirectory,
        workplaces: WorkplaceDirectory,
        divisions: DivisionDirectory,
        queue: TaskQueue,
        bus: EventBus,
        start_team_issue: StartTeamIssue,
    ) -> None:
        self.repo, self.issues, self.tasks, self.members = repo, issues, tasks, members
        self.workplaces, self.divisions, self.queue, self.bus = workplaces, divisions, queue, bus
        self.start_team_issue = start_team_issue
        self.reader = Reader(issues, workplaces)

    async def _announce(self, done: _Changes) -> None:
        if done.issue is not None:
            await self.bus.publish(
                DivisionIssueChanged(division_id=done.issue.division_id, issue_id=done.issue.id)  # type: ignore[arg-type]
            )
            for note in done.notes:
                await self.bus.publish(DivisionNoted(division_id=done.issue.division_id, note=note))
        for task in done.tasks:
            await self.bus.publish(TaskChanged(task=task))
            self.queue.submit(task.employee_id, task.id)  # type: ignore[arg-type]
        for issue in done.made:
            await self.bus.publish(IssueChanged(issue=issue))
            try:
                await self.start_team_issue(issue.id)  # type: ignore[arg-type]
            except DomainError as exc:  # e.g. that team has no lead now: the issue waits on its board
                log.info("team issue %s did not start: %s", issue.id, exc)

    def _lead_of(self, office_id: Optional[int]) -> Optional[Member]:
        if office_id is None:
            return None
        return next((m for m in self.members.members_of(office_id) if m.is_lead), None)

    def _head(self, d: DivisionIssue) -> tuple[Member, int]:
        """The division's head team now, and its 👑 lead."""
        info = _division(self.divisions, d.division_id)
        if info.head_office_id is None:
            raise Invalid(NO_HEAD)
        lead = self._lead_of(info.head_office_id)
        if lead is None:
            raise Invalid(NO_HEAD_LEAD)
        return lead, info.head_office_id

    def _head_present(self, d: DivisionIssue) -> Optional[Member]:
        """The head who chaired this meeting or report, if still the lead of that team."""
        head = self.members.find(d.head_id) if d.head_id else None
        return head if head is not None and head.is_lead and head.office_id == d.head_office_id else None

    def _seats(self, d: DivisionIssue) -> list[brief.TeamSeat]:
        info = self.divisions.find(d.division_id)
        blurbs = {t.office_id: t.blurb for t in info.teams} if info else {}
        seats = []
        for office_id in d.office_ids:
            lead = self._lead_of(office_id)
            seats.append(
                brief.TeamSeat(
                    office_id,
                    self.reader.team_name(office_id),
                    blurbs.get(office_id, ""),
                    lead.id if lead else None,
                    lead.name if lead else "(팀장 없음)",
                )
            )
        return seats

    def _ensure_idle(self, d: DivisionIssue) -> None:
        if any(t.is_active for t in self.tasks.list_by_division_issue(d.id)):  # type: ignore[arg-type]
            raise Conflict("이 본부 이슈의 이전 차례가 아직 끝나지 않았어요. 끝난 뒤 다시 시도해 주세요.")

    def _turn(self, d: DivisionIssue, kind: TaskKind, member: Member, prompt: str, step: int) -> Task:
        return self.tasks.add(
            Task.assign(member.office_id, member.id, prompt, kind, issue_step=step, division_issue_id=d.id)
        )

    def _note(self, d: DivisionIssue, speaker_id: int, office_id: int, kind: str, text: str) -> DivisionNote:
        return self.repo.add_note(DivisionNote.said(d, speaker_id, office_id, kind, text))

    def _fail_now(self, d: DivisionIssue, reason: str) -> _Changes:
        before = d.status
        d.fail(reason)
        return _Changes(issue=d if self.repo.save(d, expect=before) else None)

    def _names(self, d: DivisionIssue) -> dict[int, str]:
        names: dict[int, str] = {}
        for office_id in {*d.office_ids, d.head_office_id}:
            if office_id is not None:
                names.update({m.id: m.name for m in self.members.members_of(office_id)})
        return names

    # ---------- the meeting ----------

    def _open(self, d: DivisionIssue, head: Member) -> Task:
        return self._turn(d, TaskKind.DIVISION_OPEN, head, brief.division_open_prompt(d, self._seats(d)), d.meetings)

    def _next_turn(self, d: DivisionIssue, head: Member, done: _Changes) -> None:
        """Every other team's lead speaks once, in the teams' order; then the head proposes the split."""
        order = [o for o in d.office_ids if o != d.head_office_id]
        notes = self.repo.notes(d.id, d.meetings)  # type: ignore[arg-type]
        spoken = sum(1 for n in notes if n.kind == "opinion")
        seats = self._seats(d)
        while spoken < len(order):
            office_id = order[spoken]
            lead = self._lead_of(office_id)
            if lead is not None:
                seat = next(s for s in seats if s.office_id == office_id)
                prompt = brief.division_opinion_prompt(d, notes, self._names(d), lead, seat, seats)
                done.tasks.append(self._turn(d, TaskKind.DIVISION_OPINION, lead, prompt, d.meetings))
                return
            done.notes.append(self._note(d, 0, office_id, "opinion", "(팀장이 없어 말하지 못했어요)"))
            spoken += 1
        notes = self.repo.notes(d.id, d.meetings)  # type: ignore[arg-type]
        prompt = brief.division_close_prompt(d, notes, self._names(d), seats)
        done.tasks.append(self._turn(d, TaskKind.DIVISION_CLOSE, head, prompt, d.meetings))

    def _meeting_turn_ended(self, d: DivisionIssue, task: Task) -> _Changes:
        speaker = self.members.find(task.employee_id)
        if task.status is not TaskStatus.DONE:
            word = "취소되어" if task.status is TaskStatus.CANCELLED else "실패해서"
            name = speaker.name if speaker else "팀장"
            return self._fail_now(d, f"{name}의 본부 회의 차례가 {word} 회의를 멈췄어요.")
        head = self._head_present(d)
        if head is None:
            return self._fail_now(d, "본부장이 자리에 없어 회의를 멈췄어요.")
        done = _Changes(issue=d)
        if task.kind is TaskKind.DIVISION_CLOSE:
            try:
                split = brief.read_split(task.result, set(d.office_ids))
            except Invalid as exc:
                return self._fail_now(d, f"본부장이 낸 나누기 안을 쓸 수 없어요: {exc}")
            d.split_made(split)
            if not self.repo.save(d, expect=DivisionStatus.MEETING):
                return _Changes()
            done.notes.append(self._note(d, head.id, head.office_id, "close", split.summary or "나누기 안을 냈어요."))
            return done
        kind = "open" if task.kind is TaskKind.DIVISION_OPEN else "opinion"
        text = (task.result or "").strip() or "(의견 없음)"
        done.notes.append(self._note(d, task.employee_id, task.office_id, kind, text))
        self._next_turn(d, head, done)
        return done

    # ---------- the parts ----------

    def _handoff(self, d: DivisionIssue, index: int, team: dict[int, Issue]) -> list[Handoff]:
        """What the earlier parts' teams reported (only those that were ✅ done)."""
        assert d.split is not None
        out = []
        for a in d.split.parts[index].after:
            issue_id = d.part_issues[a]
            made = team.get(issue_id) if issue_id is not None else None
            if made is not None and made.status is IssueStatus.DONE and made.report:
                out.append(Handoff(self.reader.team_name(made.office_id), made.report))
        return out

    def _go_on(self, d: DivisionIssue) -> _Changes:
        """RUNNING: make (and later start) every part that may start; when every part ended, the head collects."""
        if d.status is not DivisionStatus.RUNNING or d.split is None:
            return _Changes()
        done = _Changes()
        changed = False
        while True:  # a part whose office is gone is skipped: the parts after it may change state
            team = _team_issues(self.issues, d)
            states = _states(d, team)
            ready = [i for i, s in enumerate(states) if s is PartState.READY]
            if not ready:
                break
            for i in ready:
                part = d.split.parts[i]
                if self.workplaces.find(part.office_id) is None:
                    d.skip(i)  # the team's office was closed
                else:
                    issue = Issue.part_of(
                        part.office_id,
                        d.id,
                        i,
                        part.title,
                        part.body,
                        d.priority,
                        self._handoff(d, i, team),  # type: ignore[arg-type]
                    )
                    self.issues.add(issue)
                    d.part_started(i, issue.id)  # type: ignore[arg-type]
                    done.made.append(issue)
                changed = True
        states = _states(d, _team_issues(self.issues, d))
        if states and all(s.is_final for s in states):
            return self._collect(d, done)
        if changed:
            if not self.repo.save(d, expect=DivisionStatus.RUNNING):
                return _Changes()
            done.issue = d
        return done

    # ---------- the report ----------

    def _collect(self, d: DivisionIssue, done: _Changes, note: str = "", again: bool = False) -> _Changes:
        """Every part ended (or 🔁 다시 모으기): the division's head team's lead, now, writes the report."""
        before = d.status
        head: Optional[Member] = None
        head_office: Optional[int] = None
        reason = ""
        try:
            head, head_office = self._head(d)
        except DomainError as exc:
            reason = str(exc)
        d.start_collect(head.id if head else 0, head_office or 0, note, again)
        if head is None:
            d.fail(f"보고를 모으지 못했어요: {reason}")
            if not self.repo.save(d, expect=before):
                return _Changes()
            done.issue = d
            return done
        if not self.repo.save(d, expect=before):
            return _Changes()
        done.issue = d
        assert d.split is not None
        team = _team_issues(self.issues, d)
        states = _states_for_report(d, team)
        reports = {}
        for i, issue_id in enumerate(d.part_issues):
            made = team.get(issue_id) if issue_id is not None else None
            if made is not None and made.report:
                reports[i] = made.report
        names = {o: self.reader.team_name(o) for o in {p.office_id for p in d.split.parts}}
        prompt = brief.division_report_prompt(d, d.split, states, reports, names)
        done.tasks.append(self._turn(d, TaskKind.DIVISION_REPORT, head, prompt, d.collect_step))
        return done

    # ---------- stopping ----------

    async def _stop_turns(self, d: DivisionIssue, cancel: CancelTask) -> None:
        for task in self.tasks.list_by_division_issue(d.id):  # type: ignore[arg-type]
            if task.is_active:
                await _stop(cancel, task.id)  # type: ignore[arg-type]


def _states_for_report(d: DivisionIssue, team: dict[int, Issue]) -> list[str]:
    """done / closed / skipped for each part (what the report's status word is made from)."""
    words = []
    for s in _states(d, team):
        words.append("done" if s is PartState.DONE else "skipped" if s is PartState.SKIPPED else "closed")
    return words


async def _stop(cancel: CancelTask, task_id: int) -> None:
    for _ in range(CANCEL_TRIES):  # a claude that is just spawning can't be stopped for a moment
        try:
            return await cancel(task_id)
        except Conflict:
            await asyncio.sleep(0.1)
    log.warning("task %s kept running after its division issue stopped", task_id)


class StartDivisionIssue(_Division):
    """📋 본부 처리 (or 🔁 다시 회의 with a memo): the head opens the division meeting."""

    async def __call__(self, issue_id: int, note: str = "") -> DivisionIssueView:
        d = _load(self.repo, issue_id)
        head, head_office = self._head(d)
        self._ensure_idle(d)
        d.start_meeting(head.id, head_office, note)
        self.repo.save(d)
        await self._announce(_Changes(issue=d, tasks=[self._open(d, head)]))
        return self.reader.view(d)


class ReviseSplit(_Division):
    """✏️ 나누기 안 고치기: the owner edits teams, titles, bodies, order, or drops parts."""

    async def __call__(self, issue_id: int, raw: dict, split_key: str) -> DivisionIssueView:  # type: ignore[type-arg]
        d = _load(self.repo, issue_id)
        d.ensure_split_seen(split_key)
        d.revise_split(Split.parse(raw, set(d.office_ids)))
        if not self.repo.save(d, expect=DivisionStatus.SPLIT_READY):
            raise Conflict("본부 이슈가 그사이 바뀌었어요. 다시 확인해 주세요.")
        await self._announce(_Changes(issue=d))
        return self.reader.view(d)


class ApproveSplit(_Division):
    """▶ 나누기: the parts that may start become team issues and their teams' meetings open at once."""

    async def __call__(self, issue_id: int, split_key: str) -> DivisionIssueView:
        d = _load(self.repo, issue_id)
        split = d.ensure_split_seen(split_key)
        for i, part in enumerate(split.parts):
            if self.workplaces.find(part.office_id) is None:
                raise Invalid(f"{i + 1}번 몫의 팀 사무실이 없어요. 안을 고쳐 주세요.")
        self._ensure_idle(d)
        d.approve_split()
        if not self.repo.save(d, expect=DivisionStatus.SPLIT_READY):
            raise Conflict("본부 이슈가 그사이 바뀌었어요. 다시 확인해 주세요.")
        done = self._go_on(d)
        done.issue = done.issue or d
        await self._announce(done)
        return self.reader.view(d)


class DecidePart(_Division):
    """An earlier part ended without being done: ▶ 그래도 시작 (start=True) or 건너뛰기 (start=False)."""

    async def __call__(self, issue_id: int, index: int, start: bool) -> DivisionIssueView:
        d = _load(self.repo, issue_id)
        states = _states(d, _team_issues(self.issues, d))
        if not 0 <= index < len(states):
            raise Invalid("없는 몫이에요.")
        if start and states[index] is not PartState.BLOCKED:
            raise Conflict("앞 팀이 끝나지 않았거나 이미 시작한 몫이에요.")
        if start:
            d.force(index)
        else:
            d.skip(index)
        if not self.repo.save(d, expect=DivisionStatus.RUNNING):
            raise Conflict("본부 이슈가 그사이 바뀌었어요. 다시 확인해 주세요.")
        done = self._go_on(d)
        done.issue = done.issue or d
        await self._announce(done)
        return self.reader.view(d)


class Recollect(_Division):
    """🔁 다시 모으기 (with a memo): after the report, or after collecting failed."""

    async def __call__(self, issue_id: int, note: str = "") -> DivisionIssueView:
        d = _load(self.repo, issue_id)
        self._ensure_idle(d)
        if d.split is None:
            raise Conflict("나누기 안이 없어 모을 수 없어요.")
        done = self._collect(d, _Changes(), note=note, again=True)
        if done.issue is None:
            raise Conflict("본부 이슈가 그사이 바뀌었어요. 다시 확인해 주세요.")
        await self._announce(done)
        return self.reader.view(d)


class FinishDivisionIssue(_Division):
    """✅ 완료: the owner accepts the division report."""

    async def __call__(self, issue_id: int) -> DivisionIssueView:
        d = _load(self.repo, issue_id)
        d.finish()
        if not self.repo.save(d, expect=DivisionStatus.REVIEW):
            raise Conflict("본부 이슈가 그사이 바뀌었어요. 다시 확인해 주세요.")
        await self._announce(_Changes(issue=d))
        return self.reader.view(d)


CloseTeamIssue = Callable[[int], Awaitable[object]]  # issues.CloseIssue


class CloseDivisionIssue(_Division):
    """닫기: the division issue is dropped. The head's and leads' turns stop, and the team issues that have not
    ended are closed too (their own turns and tasks stop with them)."""

    def __init__(self, *args: object, cancel: CancelTask, close_team_issue: CloseTeamIssue) -> None:
        super().__init__(*args)  # type: ignore[arg-type]
        self.cancel, self.close_team_issue = cancel, close_team_issue

    async def __call__(self, issue_id: int) -> DivisionIssueView:
        d = _load(self.repo, issue_id)
        d.close()
        self.repo.save(d)  # closed first: nothing that ends from now on moves it on
        await self._announce(_Changes(issue=d))
        await self._stop_turns(d, self.cancel)
        own = {i for i in d.part_issues if i is not None}
        for team_issue in _team_issues(self.issues, d).values():
            if team_issue.id in own and team_issue.status not in (IssueStatus.DONE, IssueStatus.CLOSED):
                try:
                    await self.close_team_issue(team_issue.id)  # type: ignore[arg-type]
                except DomainError:
                    pass  # it ended in between
        return self.reader.view(d)


class AdvanceDivision(_Division):
    """Moves division issues on: a head's or lead's turn ended (TaskChanged), or a team issue moved
    (IssueChanged). Subscribed by main.py."""

    async def task_changed(self, task: Task) -> None:
        if task.division_issue_id is None or task.is_active:
            return
        d = self.repo.get(task.division_issue_id)
        if d is None or not d.is_active:
            return
        await self._announce(self._step(d, task))

    def _step(self, d: DivisionIssue, task: Task) -> _Changes:
        if task.kind in (TaskKind.DIVISION_OPEN, TaskKind.DIVISION_OPINION, TaskKind.DIVISION_CLOSE):
            if d.status is DivisionStatus.MEETING and task.issue_step == d.meetings:
                return self._meeting_turn_ended(d, task)
            return _Changes()
        if task.kind is TaskKind.DIVISION_REPORT and task.issue_step == d.collect_step:
            if d.status is not DivisionStatus.COLLECTING:
                return _Changes()
            if task.status is not TaskStatus.DONE:
                return self._fail_now(d, "본부장의 보고가 끝나지 않았어요.")
            d.collected(task.result or "")
            return _Changes(issue=d if self.repo.save(d, expect=DivisionStatus.COLLECTING) else None)
        return _Changes()

    async def issue_changed(self, issue: Issue) -> None:
        """A team issue moved: a later part may start, or every part ended. The board reads it again either way."""
        if issue.parent_id is None:
            return
        d = self.repo.get(issue.parent_id)
        if d is None or d.status in (DivisionStatus.DONE, DivisionStatus.CLOSED):
            return
        done = self._go_on(d)
        done.issue = done.issue or d  # its parts' states changed: announce it
        await self._announce(done)

    async def offices_changed(self) -> None:
        """An office closed (its team issues are gone with no event): running division issues look again."""
        for d in self.repo.list_by_status(DivisionStatus.RUNNING):
            fresh = self.repo.get(d.id)  # type: ignore[arg-type]  # the last announce awaited
            if fresh is not None:
                done = self._go_on(fresh)
                if done.issue is not None or done.made:
                    await self._announce(done)

    async def after_leaving(self) -> None:
        """Someone left: their waiting turns were cancelled with no event. A meeting or report with nothing
        waiting or running any more stops."""
        for status in (DivisionStatus.MEETING, DivisionStatus.COLLECTING):
            for d in self.repo.list_by_status(status):
                fresh = self.repo.get(d.id)  # type: ignore[arg-type]
                if fresh is not None and fresh.is_active and self._stuck(fresh):
                    await self._announce(self._fail_now(fresh, STALLED))

    async def after_restart(self) -> None:
        """At startup, after RecoverWork: a meeting or report that lost its turn fails; running ones go on (a
        team issue may have been ✅ done just before the stop)."""
        for status in (DivisionStatus.MEETING, DivisionStatus.COLLECTING):
            for d in self.repo.list_by_status(status):
                if self._stuck(d):
                    self._fail_now(d, STALLED)
        await self.offices_changed()

    def _stuck(self, d: DivisionIssue) -> bool:
        return not any(t.is_active for t in self.tasks.list_by_division_issue(d.id))  # type: ignore[arg-type]


class ClearDivisionIssues:
    """The division was deleted: its board goes (the turns still running stop). Team issues stay on their
    teams' boards as ordinary issues."""

    def __init__(
        self, repo: DivisionIssueRepository, issues: IssueRepository, tasks: TaskRepository, cancel: CancelTask
    ) -> None:
        self.repo, self.issues, self.tasks, self.cancel = repo, issues, tasks, cancel

    async def __call__(self, division_id: int) -> None:
        active = [d for d in self.repo.list_by_division(division_id) if d.is_active]
        for d in active:
            d.close()
            self.repo.save(d)
        for d in active:
            for task in self.tasks.list_by_division_issue(d.id):  # type: ignore[arg-type]
                if task.is_active:
                    await _stop(self.cancel, task.id)  # type: ignore[arg-type]
        ids = self.repo.delete_by_division(division_id)
        if ids:
            self.issues.detach_parts(ids)  # ordinary issues from now on: no later division issue can claim them
            self.tasks.delete_division_work(ids)


__all__ = [
    "MAX_TEAMS",
    "AdvanceDivision",
    "ApproveSplit",
    "ClearDivisionIssues",
    "CloseDivisionIssue",
    "DecidePart",
    "DivisionIssueDetail",
    "DivisionIssueView",
    "DivisionNoteView",
    "FinishDivisionIssue",
    "GetDivisionIssue",
    "ListDivisionIssues",
    "PostDivisionIssue",
    "Recollect",
    "ReviseSplit",
    "StartDivisionIssue",
    "note_view",
]
