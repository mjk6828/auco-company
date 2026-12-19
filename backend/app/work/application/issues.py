"""Issue use cases: the office board (📌), and the issue's way from posting to review."""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from typing import Optional

from ...shared.domain import Conflict, Invalid, NotFound, iso
from ...shared.events import EventBus
from ..domain import meeting_brief as brief
from ..domain.events import IssueChanged, MeetingNoted, TaskChanged
from ..domain.issue import Issue, IssueStatus, MeetingNote, NoteKind, Plan, Priority
from ..domain.plan_progress import ItemState, progress
from ..domain.ports import IssueRepository, Member, MemberDirectory, TaskQueue, TaskRepository, WorkplaceDirectory
from ..domain.task import Task, TaskKind, TaskStatus
from .use_cases import CancelTask, TaskView, task_view

log = logging.getLogger(__name__)


# ---------- read models ----------


@dataclass(frozen=True)
class PlanItemView:
    assignee_id: int
    prompt: str
    after: list[int]


@dataclass(frozen=True)
class PlanView:
    summary: str
    tasks: list[PlanItemView]
    key: str  # send back with ▶ 진행 (see Issue.ensure_plan_seen)


@dataclass(frozen=True)
class GitHubView:
    """🐙 where an imported issue came from. `url` is made by us from the checked repo and number."""

    repo: str
    number: int
    url: str
    state: Optional[str]  # open / closed, as GitHub said when last read
    synced_at: Optional[str]
    comment_url: Optional[str] = None  # the last report posted there
    commented_at: Optional[str] = None


@dataclass(frozen=True)
class IssueView:
    id: int
    office_id: int
    title: str
    body: str
    priority: str
    status: str
    lead_id: Optional[int]
    rounds: int
    meetings: int
    attendees: list[int]
    plan: Optional[PlanView]
    report: Optional[str]
    notes: list[str]
    failure: Optional[str]
    created_at: Optional[str]
    updated_at: Optional[str]
    github: Optional[GitHubView] = None
    parent_id: Optional[int] = None  # 🏢 a team's share of this division issue
    part_index: Optional[int] = None
    handoff: list[dict[str, str]] = field(default_factory=list)  # 🏢 earlier teams' reports (agent text)


@dataclass(frozen=True)
class NoteView:
    id: int
    issue_id: int
    meeting: int
    speaker_id: int
    kind: str
    round: int
    text: str
    created_at: Optional[str]


@dataclass(frozen=True)
class IssueDetail:
    issue: IssueView
    minutes: list[NoteView]
    tasks: list[TaskView]
    progress: list[str]  # per plan item of the current round (ItemState values); empty without a plan
    plan_tasks: list[Optional[int]]  # per plan item: the task made for it in the current round


def plan_tasks(issue: Issue, tasks: list[Task]) -> dict[int, Task]:
    """Plan index → the task made for it in the current round."""
    found: dict[int, Task] = {}
    for t in tasks:
        index = issue.plan_index(t.issue_step) if t.kind is TaskKind.ISSUE else None
        if index is not None:
            found[index] = t
    return found


def plan_states(issue: Issue, made: dict[int, Task], present: set[int]) -> list[ItemState]:
    if issue.plan is None:
        return []
    return progress(issue.plan, {i: t.status for i, t in made.items()}, present)


def issue_view(i: Issue) -> IssueView:
    plan = (
        PlanView(
            i.plan.summary, [PlanItemView(t.assignee_id, t.prompt, list(t.after)) for t in i.plan.items], i.plan.key
        )
        if i.plan
        else None
    )
    return IssueView(
        id=i.id or 0,
        office_id=i.office_id,
        title=i.title,
        body=i.body,
        priority=i.priority.value,
        status=i.status.value,
        lead_id=i.lead_id,
        rounds=i.rounds,
        meetings=i.meetings,
        attendees=list(i.attendees),
        plan=plan,
        report=i.report,
        notes=list(i.notes),
        failure=i.failure,
        created_at=iso(i.created_at),
        updated_at=iso(i.updated_at),
        github=GitHubView(
            i.github.repo,
            i.github.number,
            i.github.url,
            i.gh_state,
            iso(i.gh_synced_at),
            i.gh_comment_url,
            iso(i.gh_commented_at),
        )
        if i.github
        else None,
        parent_id=i.parent_id,
        part_index=i.part_index,
        handoff=[{"team": h.team, "text": h.text} for h in i.handoff],
    )


def note_view(n: MeetingNote) -> NoteView:
    return NoteView(
        id=n.id or 0,
        issue_id=n.issue_id,
        meeting=n.meeting,
        speaker_id=n.speaker_id,
        kind=n.kind.value,
        round=n.round,
        text=n.text,
        created_at=iso(n.created_at),
    )


def _load(issues: IssueRepository, issue_id: int) -> Issue:
    issue = issues.get(issue_id)
    if issue is None:
        raise NotFound("이슈를 찾을 수 없어요.")
    return issue


# ---------- the board ----------


class PostIssue:
    """📌 이슈 등록."""

    def __init__(self, issues: IssueRepository, workplaces: WorkplaceDirectory, bus: EventBus) -> None:
        self.issues, self.workplaces, self.bus = issues, workplaces, bus

    async def __call__(self, office_id: int, title: str, body: str = "", priority: str = "normal") -> IssueView:
        if self.workplaces.find(office_id) is None:
            raise NotFound("사무실을 찾을 수 없어요.")
        issue = self.issues.add(Issue.post(office_id, title, body, Priority.parse(priority)))
        await self.bus.publish(IssueChanged(issue=issue))
        return issue_view(issue)


class EditIssue:
    def __init__(self, issues: IssueRepository, bus: EventBus) -> None:
        self.issues, self.bus = issues, bus

    async def __call__(
        self, issue_id: int, title: Optional[str] = None, body: Optional[str] = None, priority: Optional[str] = None
    ) -> IssueView:
        issue = _load(self.issues, issue_id)
        issue.edit(title, body, Priority.parse(priority) if priority is not None else None)
        self.issues.save(issue)
        await self.bus.publish(IssueChanged(issue=issue))
        return issue_view(issue)


class ListIssues:
    def __init__(self, issues: IssueRepository) -> None:
        self.issues = issues

    def __call__(self, office_id: int, status: Optional[str] = None) -> list[IssueView]:
        if status is not None:
            try:
                wanted: Optional[IssueStatus] = IssueStatus(status)
            except ValueError:
                raise Invalid("알 수 없는 이슈 상태예요.") from None
        else:
            wanted = None
        return [issue_view(i) for i in self.issues.list_by_office(office_id, wanted)]


class GetIssue:
    """The issue with every meeting's minutes and the tasks it made."""

    def __init__(self, issues: IssueRepository, tasks: TaskRepository, members: MemberDirectory) -> None:
        self.issues, self.tasks, self.members = issues, tasks, members

    def __call__(self, issue_id: int) -> IssueDetail:
        issue = _load(self.issues, issue_id)
        tasks = self.tasks.list_by_issue(issue_id)
        made = plan_tasks(issue, tasks)
        present = {m.id for m in self.members.members_of(issue.office_id)}
        n = len(issue.plan.items) if issue.plan else 0
        return IssueDetail(
            issue=issue_view(issue),
            minutes=[note_view(n) for n in self.issues.notes(issue_id)],
            tasks=[task_view(t) for t in tasks],
            progress=[s.value for s in plan_states(issue, made, present)],
            plan_tasks=[made[i].id if i in made else None for i in range(n)],
        )


class CloseIssue:
    """닫기: the owner drops the issue. Its meeting turns and tasks still waiting or running are cancelled."""

    def __init__(self, issues: IssueRepository, tasks: TaskRepository, cancel: CancelTask, bus: EventBus) -> None:
        self.issues, self.tasks, self.cancel, self.bus = issues, tasks, cancel, bus

    async def __call__(self, issue_id: int) -> IssueView:
        issue = _load(self.issues, issue_id)
        issue.close()
        self.issues.save(issue)  # closed first: nothing that finishes from now on moves it on
        await self.bus.publish(IssueChanged(issue=issue))
        for task in self.tasks.list_by_issue(issue_id):
            if task.is_active:
                await self._stop(task.id)  # type: ignore[arg-type]
        return issue_view(issue)

    async def _stop(self, task_id: int) -> None:
        # a task whose claude is just spawning can't be stopped for a moment: try again briefly
        for _ in range(CANCEL_TRIES):
            try:
                return await self.cancel(task_id)
            except Conflict:
                await asyncio.sleep(0.1)
        log.warning("task %s kept running after its issue was closed", task_id)


CANCEL_TRIES = 30


class ClearOfficeIssues:
    """The office closed (nobody was working): its board and the issue work go with it (the employees' own tasks
    are cleared through staff)."""

    def __init__(self, issues: IssueRepository, tasks: TaskRepository) -> None:
        self.issues, self.tasks = issues, tasks

    def __call__(self, office_id: int) -> None:
        self.issues.delete_by_office(office_id)
        self.tasks.delete_issue_work(office_id)


# ---------- the meeting ----------

NO_LEAD = "팀장이 없어요. 직원 정보에서 👑 팀장을 먼저 정해 주세요."


def _lead_of(members: MemberDirectory, office_id: int) -> Member:
    lead = next((m for m in members.members_of(office_id) if m.is_lead), None)
    if lead is None:
        raise Invalid(NO_LEAD)
    return lead


@dataclass
class _Changes:
    """What one step wrote, to announce after every write is done.

    The app runs on one asyncio loop. A step reads and writes the database with no await in between, and only then
    publishes (publishing awaits the browsers). So nothing else (닫기, another task ending, a sweep) can run in
    the middle of a step and see half of it, or have its own write overwritten."""

    issue: Optional[Issue] = None  # saved: announce it
    office_id: int = 0  # where the notes were said
    notes: list[MeetingNote] = field(default_factory=list)
    tasks: list[Task] = field(default_factory=list)


class _Meeting:
    """Shared steps: put a turn in an employee's queue, write the minutes, run the plan, stop the issue when it
    can't go on."""

    def __init__(
        self, issues: IssueRepository, tasks: TaskRepository, members: MemberDirectory, queue: TaskQueue, bus: EventBus
    ) -> None:
        self.issues, self.tasks, self.members, self.queue, self.bus = issues, tasks, members, queue, bus

    async def _announce(self, done: _Changes) -> None:
        if done.issue is not None:
            await self.bus.publish(IssueChanged(issue=done.issue))
        for note in done.notes:
            await self.bus.publish(MeetingNoted(office_id=done.office_id, note=note))
        for task in done.tasks:
            await self.bus.publish(TaskChanged(task=task))
            self.queue.submit(task.employee_id, task.id)  # type: ignore[arg-type]

    def _ensure_idle(self, issue: Issue) -> None:
        if any(t.is_active for t in self.tasks.list_by_issue(issue.id)):  # type: ignore[arg-type]
            raise Conflict("이 이슈의 이전 업무가 아직 끝나지 않았어요. 끝난 뒤 다시 시도해 주세요.")

    def _turn(self, issue: Issue, kind: TaskKind, member: Member, prompt: str) -> Task:
        # a meeting turn remembers which meeting it belongs to: a late answer from an earlier one is ignored
        return self.tasks.add(
            Task.assign(issue.office_id, member.id, prompt, kind, issue_id=issue.id, issue_step=issue.meetings)
        )

    def _open(self, issue: Issue, lead: Member) -> Task:
        others = [m for m in self.members.members_of(issue.office_id) if m.id != lead.id]
        return self._turn(issue, TaskKind.MEETING_OPEN, lead, brief.open_prompt(issue, others))

    def _note(self, issue: Issue, speaker_id: int, kind: NoteKind, round_: int, text: str) -> MeetingNote:
        return self.issues.add_note(MeetingNote.said(issue.id, speaker_id, kind, round_, text, issue.meetings))  # type: ignore[arg-type]

    def _fail_now(self, issue: Issue, reason: str) -> _Changes:
        before = issue.status
        issue.fail(reason)
        return _Changes(issue=issue if self.issues.save(issue, expect=before) else None)

    async def _fail(self, issue: Issue, reason: str) -> None:
        await self._announce(self._fail_now(issue, reason))

    # ---------- the plan ----------

    def _continue_plan(self, issue: Issue) -> _Changes:
        """Start every item that may start; when all have ended, the lead writes the report."""
        plan = issue.plan
        if plan is None or issue.status is not IssueStatus.IN_PROGRESS:
            return _Changes()
        made = plan_tasks(issue, self.tasks.list_by_issue(issue.id))  # type: ignore[arg-type]
        states = plan_states(issue, made, {m.id for m in self.members.members_of(issue.office_id)})
        started = [
            self.tasks.add(
                Task.assign(
                    issue.office_id,
                    plan.items[i].assignee_id,
                    plan.items[i].prompt,
                    TaskKind.ISSUE,
                    issue_id=issue.id,
                    issue_step=issue.plan_step(i),
                )
            )
            for i, s in enumerate(states)
            if s is ItemState.READY
        ]
        if started or not all(s.is_final for s in states):
            return _Changes(tasks=started)  # someone is (now) working
        lead = self.members.find(issue.lead_id) if issue.lead_id else None
        if lead is None or lead.office_id != issue.office_id:
            return self._fail_now(issue, "팀장이 자리에 없어 보고를 받지 못했어요.")
        issue.start_report()
        if not self.issues.save(issue, expect=IssueStatus.IN_PROGRESS):
            return _Changes()
        team = self.members.members_of(issue.office_id)
        results = {i: t.result or "" for i, t in made.items()}
        prompt = brief.report_prompt(issue, plan, [s.value for s in states], results, {m.id: m.name for m in team})
        report = self.tasks.add(
            Task.assign(
                issue.office_id, lead.id, prompt, TaskKind.REPORT, issue_id=issue.id, issue_step=issue.report_step
            )
        )
        return _Changes(issue=issue, tasks=[report])


class StartIssue(_Meeting):
    """📋 이슈 처리: the lead takes the issue and opens a meeting (also after a failure)."""

    async def __call__(self, issue_id: int, rounds: int = 1) -> IssueView:
        issue = _load(self.issues, issue_id)
        lead = _lead_of(self.members, issue.office_id)
        self._ensure_idle(issue)
        issue.start_meeting(lead.id, rounds)
        self.issues.save(issue)
        await self._announce(_Changes(issue=issue, tasks=[self._open(issue, lead)]))
        return issue_view(issue)


class RethinkIssue(_Meeting):
    """🔁 다시 회의: the owner sends the plan or the report back, with a memo for the team."""

    async def __call__(self, issue_id: int, note: str = "") -> IssueView:
        issue = _load(self.issues, issue_id)
        lead = _lead_of(self.members, issue.office_id)
        self._ensure_idle(issue)
        issue.rethink(lead.id, note)
        self.issues.save(issue)
        await self._announce(_Changes(issue=issue, tasks=[self._open(issue, lead)]))
        return issue_view(issue)


class AdvanceIssue(_Meeting):
    """Moves an issue on when one of its tasks ends (subscribed to TaskChanged by main.py)."""

    async def __call__(self, task: Task) -> None:
        if task.issue_id is None or task.is_active:
            return
        issue = self.issues.get(task.issue_id)
        if issue is None or not issue.is_active:
            return  # closed (its tasks were cancelled) or already failed
        await self._announce(self._step(issue, task))

    def _step(self, issue: Issue, task: Task) -> _Changes:
        if task.kind.is_talk and issue.status is IssueStatus.MEETING and task.issue_step == issue.meetings:
            return self._meeting_turn_ended(issue, task)
        if task.kind is TaskKind.ISSUE and issue.plan_index(task.issue_step) is not None:
            return self._continue_plan(issue)  # a failed task is reported, not fatal: what came after it is skipped
        if task.kind is TaskKind.REPORT and task.issue_step == issue.report_step:
            if issue.status is not IssueStatus.REPORTING:
                return _Changes()
            if task.status is not TaskStatus.DONE:
                return self._fail_now(issue, "팀장의 보고가 끝나지 않았어요.")
            issue.reported(task.result or "")
            return _Changes(issue=issue if self.issues.save(issue, expect=IssueStatus.REPORTING) else None)
        return _Changes()

    def _meeting_turn_ended(self, issue: Issue, task: Task) -> _Changes:
        speaker = self.members.find(task.employee_id)
        name = speaker.name if speaker else "직원"
        if task.status is not TaskStatus.DONE:
            word = "취소되어" if task.status is TaskStatus.CANCELLED else "실패해서"
            return self._fail_now(issue, f"{name}의 회의 차례가 {word} 회의를 멈췄어요.")
        lead = self._lead_present(issue)
        if lead is None:
            return self._fail_now(issue, "팀장이 자리에 없어 회의를 멈췄어요.")
        team = self.members.members_of(issue.office_id)
        done = _Changes(office_id=issue.office_id)

        if task.kind is TaskKind.MEETING_OPEN:
            try:
                opening = brief.read_opening(task.result, [m for m in team if m.id != lead.id])
            except Invalid as exc:
                return self._fail_now(issue, str(exc))
            issue.invite(list(opening.attendees))
            if not self.issues.save(issue, expect=IssueStatus.MEETING):
                return done
            done.issue = issue
            done.notes.append(self._note(issue, lead.id, NoteKind.OPEN, 0, opening.speech))
        elif task.kind is TaskKind.MEETING_OPINION:
            opinions = self._opinions(issue)
            round_ = opinions // max(len(issue.attendees), 1) + 1
            text = brief.note_for(NoteKind.OPINION, task.result)
            done.notes.append(self._note(issue, task.employee_id, NoteKind.OPINION, round_, text))
        else:  # MEETING_CLOSE
            try:
                plan = brief.read_plan(task.result, team)
            except Invalid as exc:
                return self._fail_now(issue, f"팀장이 낸 업무 계획을 쓸 수 없어요: {exc}")
            issue.planned(plan)
            if self.issues.save(issue, expect=IssueStatus.MEETING):
                done.issue = issue
                done.notes.append(
                    self._note(issue, lead.id, NoteKind.CLOSE, 0, plan.summary or "업무 계획을 정리했어요.")
                )
            return done
        self._next_turn(issue, lead, team, done)
        return done

    def _lead_present(self, issue: Issue) -> Optional[Member]:
        lead = self.members.find(issue.lead_id) if issue.lead_id else None
        return lead if lead is not None and lead.office_id == issue.office_id else None

    def _opinions(self, issue: Issue) -> int:
        notes = self.issues.notes(issue.id, issue.meetings)  # type: ignore[arg-type]
        return sum(1 for n in notes if n.kind is NoteKind.OPINION)

    def _next_turn(self, issue: Issue, lead: Member, team: list[Member], done: _Changes) -> None:
        present = {m.id: m for m in team}
        names = {m.id: m.name for m in team}
        order = [a for _ in range(issue.rounds) for a in issue.attendees]
        spoken = self._opinions(issue)
        while spoken < len(order):
            speaker = present.get(order[spoken])
            if speaker is not None:
                notes = self.issues.notes(issue.id, issue.meetings)  # type: ignore[arg-type]
                prompt = brief.opinion_prompt(issue, notes, names, speaker)
                done.tasks.append(self._turn(issue, TaskKind.MEETING_OPINION, speaker, prompt))
                return
            # left the company mid-meeting: the seat stays empty, the meeting goes on
            round_ = spoken // len(issue.attendees) + 1
            done.notes.append(self._note(issue, order[spoken], NoteKind.OPINION, round_, "(자리에 없어요)"))
            spoken += 1
        notes = self.issues.notes(issue.id, issue.meetings)  # type: ignore[arg-type]
        done.tasks.append(
            self._turn(issue, TaskKind.MEETING_CLOSE, lead, brief.close_prompt(issue, notes, names, team))
        )

    async def after_leaving(self, office_id: int) -> None:
        """Someone in this office left: their issue turns and tasks that were waiting were cancelled with no
        event (a working employee can't leave, so nothing of theirs was running). An issue with nothing waiting
        or running any more goes on without them: an empty seat, a failed plan item, or it fails if it was the
        lead's turn."""
        for issue_id in [i.id for i in self.issues.list_by_office(office_id)]:
            issue = self.issues.get(issue_id)  # type: ignore[arg-type]  # fresh: the last announce awaited
            if issue is not None and self._stuck(issue):
                await self._announce(self._go_on(issue))

    def after_restart(self) -> list[Task]:
        """At startup, after RecoverWork failed what was running (no browser yet: nothing to announce). A plan
        goes on (the cut-off task counts as failed); a meeting or a report that lost its turn fails.
        Returns the tasks to put in the queues."""
        started: list[Task] = []
        for status in (IssueStatus.MEETING, IssueStatus.IN_PROGRESS, IssueStatus.REPORTING):
            for issue in self.issues.list_by_status(status):
                if not self._stuck(issue):
                    continue
                if status is IssueStatus.IN_PROGRESS:
                    started += self._continue_plan(issue).tasks
                else:
                    self._fail_now(issue, STALLED)
        return started

    def _stuck(self, issue: Issue) -> bool:
        return issue.is_active and not any(t.is_active for t in self.tasks.list_by_issue(issue.id))  # type: ignore[arg-type]

    def _go_on(self, issue: Issue) -> _Changes:
        if issue.status is IssueStatus.IN_PROGRESS:
            return self._continue_plan(issue)
        lead = self._lead_present(issue)
        if issue.status is IssueStatus.MEETING and lead is not None:
            notes = self.issues.notes(issue.id, issue.meetings)  # type: ignore[arg-type]
            if any(n.kind is NoteKind.OPEN for n in notes):  # the open turn is the lead's: lead here → it was held
                done = _Changes(office_id=issue.office_id)
                self._next_turn(issue, lead, self.members.members_of(issue.office_id), done)
                return done
        return self._fail_now(issue, STALLED)


STALLED = "진행하던 차례가 사라져 멈췄어요(서버 재시작이나 직원 퇴사). 다시 회의해 주세요."


# ---------- the plan and the end ----------


class RevisePlan(_Meeting):
    """✏️ 계획 고치기: the owner edits assignees, work orders, order or drops items before approving."""

    async def __call__(self, issue_id: int, raw: dict, plan_key: str) -> IssueView:  # type: ignore[type-arg]
        issue = _load(self.issues, issue_id)
        issue.ensure_plan_seen(plan_key)  # the edits start from the plan the owner saw, not one changed since
        issue.revise_plan(Plan.parse(raw, {m.id for m in self.members.members_of(issue.office_id)}))
        if not self.issues.save(issue, expect=IssueStatus.PLANNED):
            raise Conflict("이슈가 그사이 바뀌었어요. 다시 확인해 주세요.")
        await self._announce(_Changes(issue=issue))
        return issue_view(issue)


class ApprovePlan(_Meeting):
    """▶ 진행: the owner approved the plan; the first items start."""

    async def __call__(self, issue_id: int, plan_key: str) -> IssueView:
        issue = _load(self.issues, issue_id)
        issue.ensure_plan_seen(plan_key)
        if issue.plan is not None:  # someone in the plan may have left since the meeting
            issue.revise_plan(
                Plan.parse(issue.plan.to_dict(), {m.id for m in self.members.members_of(issue.office_id)})
            )
        self._ensure_idle(issue)
        issue.approve_plan()
        if not self.issues.save(issue, expect=IssueStatus.PLANNED):
            raise Conflict("이슈가 그사이 바뀌었어요. 다시 확인해 주세요.")
        started = self._continue_plan(issue)
        await self._announce(_Changes(issue=started.issue or issue, tasks=started.tasks))
        return issue_view(issue)


class FinishIssue:
    """✅ 완료: the owner accepts the report."""

    def __init__(self, issues: IssueRepository, bus: EventBus) -> None:
        self.issues, self.bus = issues, bus

    async def __call__(self, issue_id: int) -> IssueView:
        issue = _load(self.issues, issue_id)
        issue.finish()
        if not self.issues.save(issue, expect=IssueStatus.REVIEW):
            raise Conflict("이슈가 그사이 바뀌었어요. 다시 확인해 주세요.")
        await self.bus.publish(IssueChanged(issue=issue))
        return issue_view(issue)
