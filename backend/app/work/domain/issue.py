"""Issues: work the owner posts to the office board. The team lead takes one, the team meets, the owner approves
the plan, the team works, the lead reports, the owner reviews. See docs/specs/2026-12-19-issue-meeting.md."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum
from typing import Any, Optional

from ...shared.domain import Conflict, Invalid, utcnow
from ...shared.prompt_blocks import visible_text
from .github import GitHubLink, TrackerIssue

MAX_TITLE = 100
MAX_BODY = 4000
MAX_NOTE = 1000  # the owner's "다시 회의" memo
MAX_NOTES = 10
MAX_ROUNDS = 2
MAX_PLAN_ITEMS = 8
MAX_PLAN_PROMPT = 2000
MAX_SUMMARY = 2000
MAX_REPORT = 8000
MAX_SPEECH = 1500  # one meeting note as stored and as passed on to the next speaker


class Priority(str, Enum):
    LOW = "low"
    NORMAL = "normal"
    HIGH = "high"

    @classmethod
    def parse(cls, raw: str) -> Priority:
        try:
            return cls(raw)
        except ValueError:
            raise Invalid("우선순위는 low, normal, high 중 하나예요.") from None


class IssueStatus(str, Enum):
    OPEN = "open"  # on the board, nobody took it yet
    MEETING = "meeting"  # the lead and the attendees are talking it over
    PLANNED = "planned"  # the lead wrote a plan: waiting for the owner
    IN_PROGRESS = "in_progress"  # the plan's tasks are running
    REPORTING = "reporting"  # the lead is putting the results together
    REVIEW = "review"  # report ready: waiting for the owner
    DONE = "done"
    CLOSED = "closed"  # the owner dropped it
    FAILED = "failed"  # the meeting or the report could not be finished (can meet again)


FINAL = {IssueStatus.DONE, IssueStatus.CLOSED}


def _text(value: str, what: str, limit: int, required: bool = True) -> str:
    value = value.strip()
    if required and not value:
        raise Invalid(f"{what}을(를) 적어 주세요.")
    if len(value) > limit:
        raise Invalid(f"{what}은(는) {limit}자까지예요.")
    return value


_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]")


def plain(text: str) -> str:
    """Agent text that will be shown and handed to another agent: no control or bidi characters (keeps \n, \t)."""
    return _CONTROL.sub(" ", text)


def clip(text: str, n: int) -> str:
    return text if len(text) <= n else text[: n - 1] + "…"


GITHUB_CUT = "\n\n…(GitHub 본문이 길어 앞부분만 가져왔어요. 전체는 GitHub에서 보세요.)"


def _imported_title(title: str, number: int) -> str:
    """A GitHub title as a board title: one line, visible characters, at most MAX_TITLE."""
    text = " ".join(visible_text(title).split())
    return clip(text, MAX_TITLE) if text else f"GitHub 이슈 #{number}"


def _imported_body(body: str) -> str:
    """A GitHub body as a board body: visible characters (what the owner sees is what claude gets), cut to fit."""
    text = visible_text(body).strip()
    return text if len(text) <= MAX_BODY else text[: MAX_BODY - len(GITHUB_CUT)].rstrip() + GITHUB_CUT


@dataclass(frozen=True)
class PlanItem:
    assignee_id: int
    prompt: str
    after: tuple[int, ...] = ()  # 0-based indexes of earlier items that must finish first


@dataclass(frozen=True)
class Plan:
    """Value object: who does what, in which order. Written by the lead (an agent), so it is checked here and
    shown to the owner before anything runs."""

    summary: str
    items: tuple[PlanItem, ...]

    @classmethod
    def parse(cls, raw: Any, members: set[int]) -> Plan:
        """From the lead's structured output or the owner's edit. `members`: the office's current employees."""
        if not isinstance(raw, dict):
            raise Invalid("업무 계획 모양이 올바르지 않아요.")
        tasks = raw.get("tasks")
        if not isinstance(tasks, list) or not 1 <= len(tasks) <= MAX_PLAN_ITEMS:
            raise Invalid(f"업무 계획에는 업무가 1~{MAX_PLAN_ITEMS}개 있어야 해요.")
        summary = raw.get("summary", "")
        if not isinstance(summary, str):
            raise Invalid("업무 계획 요약이 글이 아니에요.")
        items: list[PlanItem] = []
        for i, t in enumerate(tasks):
            if not isinstance(t, dict):
                raise Invalid("업무 계획 모양이 올바르지 않아요.")
            assignee, prompt, after = t.get("assignee_id"), t.get("prompt"), t.get("after", [])
            if not isinstance(assignee, int) or isinstance(assignee, bool) or assignee not in members:
                raise Invalid(f"{i + 1}번 업무의 담당자가 이 사무실 직원이 아니에요.")
            if not isinstance(prompt, str):
                raise Invalid(f"{i + 1}번 업무 내용이 없어요.")
            prompt = _text(plain(prompt), f"{i + 1}번 업무 내용", MAX_PLAN_PROMPT)
            if (
                not isinstance(after, list)
                or len(after) > MAX_PLAN_ITEMS
                or any(not isinstance(a, int) or isinstance(a, bool) or not 0 <= a < i for a in after)
            ):
                raise Invalid(f"{i + 1}번 업무의 순서(after)는 앞선 업무 번호만 가리킬 수 있어요.")
            items.append(PlanItem(assignee, prompt, tuple(sorted(set(after)))))
        return cls(clip(plain(summary).strip(), MAX_SUMMARY), tuple(items))

    def to_dict(self) -> dict[str, Any]:
        return {
            "summary": self.summary,
            "tasks": [{"assignee_id": i.assignee_id, "prompt": i.prompt, "after": list(i.after)} for i in self.items],
        }

    @property
    def key(self) -> str:
        """Names this exact plan: the screen sends back the key of the plan the owner saw when approving it."""
        raw = json.dumps(self.to_dict(), ensure_ascii=False, sort_keys=True)
        return hashlib.sha256(raw.encode()).hexdigest()[:16]


MAX_HANDOFF = 4000  # one earlier team's report, as kept on the later team's issue


@dataclass(frozen=True)
class Handoff:
    """🏢 What an earlier team reported (their lead's report: agent output, passed on as a data block only)."""

    team: str
    text: str


@dataclass
class Issue:
    """Aggregate root: one piece of work on the office board, from posting to review."""

    office_id: int
    title: str
    body: str
    priority: Priority = Priority.NORMAL
    status: IssueStatus = IssueStatus.OPEN
    lead_id: Optional[int] = None
    rounds: int = 1
    plan: Optional[Plan] = None
    report: Optional[str] = None
    notes: list[str] = field(default_factory=list)  # the owner's memos for the next meeting
    failure: Optional[str] = None
    meetings: int = 0  # how many meetings were held (notes carry the meeting number)
    attendees: list[int] = field(default_factory=list)  # chosen by the lead when the current meeting opened
    github: Optional[GitHubLink] = None  # 🐙 imported from this GitHub issue
    gh_state: Optional[str] = None  # what GitHub said last time we read it: open / closed
    gh_synced_at: Optional[datetime] = None
    gh_comment_url: Optional[str] = None  # the last report posted to GitHub (made by us, see comment_url)
    gh_commented_at: Optional[datetime] = None
    parent_id: Optional[int] = None  # 🏢 a team's part of this division issue
    part_index: Optional[int] = None
    handoff: list[Handoff] = field(default_factory=list)  # 🏢 earlier teams' reports, for the meeting
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)
    updated_at: datetime = field(default_factory=utcnow)

    @classmethod
    def post(cls, office_id: int, title: str, body: str, priority: Priority = Priority.NORMAL) -> Issue:
        return cls(
            office_id=office_id,
            title=_text(title, "제목", MAX_TITLE),
            body=_text(body, "설명", MAX_BODY, required=False),
            priority=priority,
        )

    @classmethod
    def part_of(
        cls,
        office_id: int,
        parent_id: int,
        index: int,
        title: str,
        body: str,
        priority: Priority,
        handoff: list[Handoff],
    ) -> Issue:
        """🏢 ▶ 나누기: one team's share of a division issue, on that team's board (the owner checked the split)."""
        issue = cls.post(office_id, title, body, priority)
        issue.parent_id, issue.part_index = parent_id, index
        issue.handoff = [Handoff(clip(h.team, 40), clip(plain(h.text).strip(), MAX_HANDOFF)) for h in handoff]
        return issue

    @classmethod
    def import_github(cls, office_id: int, link: GitHubLink, item: TrackerIssue) -> Issue:
        """🐙 가져오기: a GitHub issue becomes a board issue (priority normal; the owner picks one if they like)."""
        issue = cls(office_id=office_id, title="", body="", github=link)
        issue._take(item)
        return issue

    def refresh_from_github(self, item: TrackerIssue) -> None:
        """🔄 다시 가져오기: the words change only while nothing has started (as with editing); the state always."""
        if self.github is None:
            raise Conflict("GitHub에서 가져온 이슈가 아니에요.")
        if self.status is IssueStatus.OPEN:
            self._take(item)
        else:
            self._seen(item)
        self._touch()

    def ensure_can_post_report(self) -> GitHubLink:
        """🐙 GitHub에 보고 올리기: only an imported issue, and only once the lead's report is in."""
        if self.github is None:
            raise Conflict("GitHub에서 가져온 이슈가 아니에요.")
        if self.status not in (IssueStatus.REVIEW, IssueStatus.DONE) or not self.report:
            raise Conflict("팀장 보고가 나온 뒤에 올릴 수 있어요.")
        return self.github

    def report_posted(self, url: Optional[str]) -> None:
        self.gh_comment_url = url or (self.github.url if self.github else None)
        self.gh_commented_at = utcnow()
        self._touch()

    def ensure_can_close_on_github(self) -> GitHubLink:
        """🐙 GitHub 이슈 닫기: only after the owner finished (or closed) it here."""
        if self.github is None:
            raise Conflict("GitHub에서 가져온 이슈가 아니에요.")
        if self.status not in (IssueStatus.DONE, IssueStatus.CLOSED):
            raise Conflict("앱에서 완료하거나 닫은 이슈만 GitHub에서 닫을 수 있어요.")
        return self.github

    def closed_on_github(self) -> None:
        self.gh_state = "closed"
        self.gh_synced_at = utcnow()
        self._touch()

    def _take(self, item: TrackerIssue) -> None:
        self.title = _imported_title(item.title, self.github.number if self.github else 0)
        self.body = _imported_body(item.body)
        self._seen(item)

    def _seen(self, item: TrackerIssue) -> None:
        self.gh_state = item.state if item.state in ("open", "closed") else None
        self.gh_synced_at = utcnow()

    def edit(self, title: Optional[str] = None, body: Optional[str] = None, priority: Optional[Priority] = None):  # type: ignore[no-untyped-def]
        if self.status is not IssueStatus.OPEN:
            raise Conflict("처리를 시작한 이슈는 고칠 수 없어요.")
        if title is not None:
            self.title = _text(title, "제목", MAX_TITLE)
        if body is not None:
            self.body = _text(body, "설명", MAX_BODY, required=False)
        if priority is not None:
            self.priority = priority
        self._touch()

    # ---------- the meeting ----------

    def start_meeting(self, lead_id: int, rounds: int = 1) -> None:
        """📋 이슈 처리 (from the board, or again after a failure)."""
        if self.status not in (IssueStatus.OPEN, IssueStatus.FAILED):
            raise Conflict("이미 처리 중인 이슈예요.")
        if not 1 <= rounds <= MAX_ROUNDS:
            raise Invalid(f"회의는 1~{MAX_ROUNDS}바퀴까지 할 수 있어요.")
        self.lead_id, self.rounds = lead_id, rounds
        self._enter_meeting()

    def rethink(self, lead_id: int, note: str = "") -> None:
        """🔁 다시 회의: the owner sends the plan or the report back with a memo."""
        if self.status not in (IssueStatus.PLANNED, IssueStatus.REVIEW, IssueStatus.FAILED):
            raise Conflict("지금은 다시 회의할 수 없어요.")
        note = _text(note, "메모", MAX_NOTE, required=False)
        if note:
            if len(self.notes) >= MAX_NOTES:
                raise Conflict(f"메모는 {MAX_NOTES}개까지예요.")
            self.notes = [*self.notes, note]
        self.lead_id = lead_id
        self._enter_meeting()

    def _enter_meeting(self) -> None:
        self.status, self.plan, self.report, self.failure = IssueStatus.MEETING, None, None, None
        self.attendees = []
        self.meetings += 1
        self._touch()

    def invite(self, attendees: list[int]) -> None:
        """The lead opened the meeting and picked who joins."""
        self._require(IssueStatus.MEETING)
        self.attendees = list(dict.fromkeys(attendees))
        self._touch()

    def planned(self, plan: Plan) -> None:
        self._require(IssueStatus.MEETING)
        self.plan, self.status = plan, IssueStatus.PLANNED
        self._touch()

    def revise_plan(self, plan: Plan) -> None:
        """The owner edits the plan before approving it."""
        self._require(IssueStatus.PLANNED)
        self.plan = plan
        self._touch()

    # ---------- the work ----------

    # a task's issue_step: meeting turns carry the meeting number; plan tasks and the report carry
    # meeting * STEPS + index, so a late answer from an earlier round is never mistaken for this one
    STEPS = 10  # > MAX_PLAN_ITEMS

    def plan_step(self, index: int) -> int:
        return self.meetings * self.STEPS + index

    def plan_index(self, step: Optional[int]) -> Optional[int]:
        if step is None or step // self.STEPS != self.meetings or step % self.STEPS >= MAX_PLAN_ITEMS:
            return None
        return step % self.STEPS

    @property
    def report_step(self) -> int:
        return self.meetings * self.STEPS + self.STEPS - 1

    def ensure_plan_seen(self, plan_key: str) -> None:
        """The owner approves what they saw: a plan changed since (new meeting, edit elsewhere) is not run."""
        self._require(IssueStatus.PLANNED)
        if self.plan is None:
            raise Conflict("업무 계획을 읽을 수 없어요. 다시 회의해 주세요.")
        if plan_key != self.plan.key:
            raise Conflict("업무 계획이 그사이 바뀌었어요. 바뀐 계획을 확인한 뒤 다시 진행해 주세요.")

    def approve_plan(self) -> Plan:
        self._require(IssueStatus.PLANNED)
        if self.plan is None:
            raise Conflict("업무 계획을 읽을 수 없어요. 다시 회의해 주세요.")
        self.status = IssueStatus.IN_PROGRESS
        self._touch()
        return self.plan

    def start_report(self) -> None:
        self._require(IssueStatus.IN_PROGRESS)
        self.status = IssueStatus.REPORTING
        self._touch()

    def reported(self, report: str) -> None:
        self._require(IssueStatus.REPORTING)
        self.report, self.status = clip(report.strip() or "보고 없이 끝났어요.", MAX_REPORT), IssueStatus.REVIEW
        self._touch()

    def finish(self) -> None:
        """✅ 완료: the owner accepts the report."""
        self._require(IssueStatus.REVIEW)
        self.status = IssueStatus.DONE
        self._touch()

    def fail(self, reason: str) -> None:
        if self.status not in (IssueStatus.MEETING, IssueStatus.IN_PROGRESS, IssueStatus.REPORTING):
            raise Conflict("이 단계에서는 실패로 바꿀 수 없어요.")
        self.status, self.failure = IssueStatus.FAILED, clip(reason, 500)
        self._touch()

    def close(self) -> IssueStatus:
        """닫기: dropped by the owner. Returns the status it had (to know what to cancel)."""
        if self.status in FINAL:
            raise Conflict("이미 끝난 이슈예요.")
        before, self.status = self.status, IssueStatus.CLOSED
        self._touch()
        return before

    @property
    def is_active(self) -> bool:
        """Something is running or waiting on the team (not the owner)."""
        return self.status in (IssueStatus.MEETING, IssueStatus.IN_PROGRESS, IssueStatus.REPORTING)

    def _require(self, status: IssueStatus) -> None:
        if self.status is not status:
            raise Conflict("지금 단계에서는 할 수 없는 일이에요.")

    def _touch(self) -> None:
        self.updated_at = utcnow()


class NoteKind(str, Enum):
    OPEN = "open"  # the lead opens the meeting
    OPINION = "opinion"
    CLOSE = "close"  # the lead's summary with the plan


@dataclass
class MeetingNote:
    """Child of Issue: one thing said in a meeting. Agent output: stored clipped, shown as text only."""

    issue_id: int
    speaker_id: int
    kind: NoteKind
    round: int
    text: str
    meeting: int = 1  # which meeting of this issue (rethink starts a new one)
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)

    @classmethod
    def said(cls, issue_id: int, speaker_id: int, kind: NoteKind, round: int, text: str, meeting: int) -> MeetingNote:  # noqa: A002
        return cls(issue_id, speaker_id, kind, round, clip(plain(text).strip(), MAX_SPEECH), meeting)
