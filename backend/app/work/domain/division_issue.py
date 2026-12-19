"""🏢 본부 이슈: work the owner posts to a division. The head (a member team's 👑 lead) and the other teams' leads
talk it over (no tools), the head proposes how to split it into team issues, the owner checks the split, each team
works its part as a normal issue (in the order the split gives: a later team starts once the earlier teams' issues
are ✅ done), and the head puts the team reports together. See docs/specs/2026-12-19-division.md."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum
from typing import Any, Optional

from ...shared.domain import Conflict, Invalid, utcnow
from .issue import (
    MAX_BODY,
    MAX_NOTE,
    MAX_NOTES,
    MAX_REPORT,
    MAX_SPEECH,
    MAX_SUMMARY,
    MAX_TITLE,
    Priority,
    _text,
    clip,
    plain,
)

MAX_TEAMS = 4  # teams taking part in one division issue (and parts in a split)
MAX_PART_BODY = 2000
COLLECT_STEP = 100_000  # a task's issue_step for the head's report: COLLECT_STEP + how many times it was asked


class DivisionStatus(str, Enum):
    OPEN = "open"
    MEETING = "meeting"  # the head and the teams' leads are talking it over
    SPLIT_READY = "split_ready"  # the head proposed a split: waiting for the owner
    RUNNING = "running"  # the teams work their parts (each a normal issue)
    COLLECTING = "collecting"  # the head is putting the team reports together
    REVIEW = "review"  # the division report is ready: waiting for the owner
    DONE = "done"
    CLOSED = "closed"
    FAILED = "failed"  # the meeting or the report could not be finished


FINAL = {DivisionStatus.DONE, DivisionStatus.CLOSED}


@dataclass(frozen=True)
class Part:
    """One team's share: becomes a normal issue on that team's board."""

    office_id: int
    title: str
    body: str
    after: tuple[int, ...] = ()  # 0-based indexes of earlier parts whose issues must be done first


@dataclass(frozen=True)
class Split:
    """Value object: which team does what, in which order. Written by the head (an agent): checked here, shown to
    the owner, and only turned into team issues when the owner presses ▶ 나누기."""

    summary: str
    parts: tuple[Part, ...]

    @classmethod
    def parse(cls, raw: Any, teams: set[int]) -> Split:
        """From the head's structured output or the owner's edit. `teams`: the offices taking part."""
        if not isinstance(raw, dict):
            raise Invalid("나누기 안 모양이 올바르지 않아요.")
        parts = raw.get("parts")
        if not isinstance(parts, list) or not 1 <= len(parts) <= MAX_TEAMS:
            raise Invalid(f"나누기 안에는 팀 몫이 1~{MAX_TEAMS}개 있어야 해요.")
        summary = raw.get("summary", "")
        if not isinstance(summary, str):
            raise Invalid("나누기 안 요약이 글이 아니에요.")
        out: list[Part] = []
        for i, p in enumerate(parts):
            if not isinstance(p, dict):
                raise Invalid("나누기 안 모양이 올바르지 않아요.")
            office, title, body, after = p.get("office_id"), p.get("title"), p.get("body", ""), p.get("after", [])
            if not isinstance(office, int) or isinstance(office, bool) or office not in teams:
                raise Invalid(f"{i + 1}번 몫의 팀이 이 본부 이슈에 참여하는 팀이 아니에요.")
            if any(o.office_id == office for o in out):
                raise Invalid(f"{i + 1}번 몫: 한 팀은 몫을 하나만 맡아요.")
            if not isinstance(title, str) or not isinstance(body, str):
                raise Invalid(f"{i + 1}번 몫의 제목이나 설명이 글이 아니에요.")
            title = _text(" ".join(plain(title).split()), f"{i + 1}번 몫의 제목", MAX_TITLE)
            body = _text(plain(body), f"{i + 1}번 몫의 설명", MAX_PART_BODY, required=False)
            if (
                not isinstance(after, list)
                or len(after) > MAX_TEAMS
                or any(not isinstance(a, int) or isinstance(a, bool) or not 0 <= a < i for a in after)
            ):
                raise Invalid(f"{i + 1}번 몫의 순서(after)는 앞선 몫 번호만 가리킬 수 있어요.")
            out.append(Part(office, title, body, tuple(sorted(set(after)))))
        return cls(clip(plain(summary).strip(), MAX_SUMMARY), tuple(out))

    def to_dict(self) -> dict[str, Any]:
        return {
            "summary": self.summary,
            "parts": [
                {"office_id": p.office_id, "title": p.title, "body": p.body, "after": list(p.after)} for p in self.parts
            ],
        }

    @property
    def key(self) -> str:
        """Names this exact split: ✏️ and ▶ 나누기 send back the key of the split the owner saw."""
        raw = json.dumps(self.to_dict(), ensure_ascii=False, sort_keys=True)
        return hashlib.sha256(raw.encode()).hexdigest()[:16]


class PartState(str, Enum):
    """Where one part stands (computed from its team issue, see `part_states`)."""

    WAITING = "waiting"  # an earlier team's issue is not done yet
    BLOCKED = "blocked"  # an earlier team's part ended without being done: the owner decides (start anyway / skip)
    READY = "ready"  # may start now (no issue yet)
    STARTED = "started"  # its team issue is on the board, not finished
    DONE = "done"  # its team issue is ✅ done
    CLOSED = "closed"  # its team issue was closed, or is gone (the office closed)
    SKIPPED = "skipped"  # the owner chose not to run it

    @property
    def is_final(self) -> bool:
        return self in (PartState.DONE, PartState.CLOSED, PartState.SKIPPED)


def part_states(
    split: Split, issue_states: list[Optional[str]], skipped: set[int], forced: set[int]
) -> list[PartState]:
    """`issue_states[i]`: the status of part i's team issue (None: not made yet; "gone": made, then deleted)."""
    states: list[PartState] = []
    for i, part in enumerate(split.parts):
        made = issue_states[i] if i < len(issue_states) else None
        if made is not None:
            states.append(
                PartState.DONE
                if made == "done"
                else PartState.CLOSED
                if made in ("closed", "gone")
                else PartState.STARTED
            )
        elif i in skipped:
            states.append(PartState.SKIPPED)
        else:
            before = [states[a] for a in part.after]
            if all(s is PartState.DONE for s in before):
                states.append(PartState.READY)
            elif all(s.is_final for s in before):
                states.append(PartState.READY if i in forced else PartState.BLOCKED)
            else:
                states.append(PartState.WAITING)
    return states


@dataclass
class DivisionIssue:
    """Aggregate root: one piece of work on a division's board, from posting to review. Its parts' team issues are
    other aggregates (Issue, with parent_id): this keeps only which issue each part became."""

    division_id: int
    title: str
    body: str
    office_ids: list[int]  # the teams taking part (the split may only give work to these)
    priority: Priority = Priority.NORMAL
    status: DivisionStatus = DivisionStatus.OPEN
    head_id: Optional[int] = None  # the head team's 👑 lead, when the meeting opened
    head_office_id: Optional[int] = None
    meetings: int = 0
    collects: int = 0
    split: Optional[Split] = None
    part_issues: list[Optional[int]] = field(default_factory=list)  # part index → its team issue id
    skipped: list[int] = field(default_factory=list)
    forced: list[int] = field(default_factory=list)  # started though an earlier part ended without being done
    report: Optional[str] = None
    notes: list[str] = field(default_factory=list)  # the owner's memos (다시 회의, 다시 모으기)
    failure: Optional[str] = None
    failed_in: Optional[str] = None  # "meeting" or "collect": what 다시 does after a failure
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)
    updated_at: datetime = field(default_factory=utcnow)

    @classmethod
    def post(
        cls,
        division_id: int,
        title: str,
        body: str,
        office_ids: list[int],
        teams: set[int],
        priority: Priority = Priority.NORMAL,
    ) -> DivisionIssue:
        """`teams`: the division's offices now. Every team takes part unless the owner picked fewer."""
        picked = list(dict.fromkeys(office_ids)) or sorted(teams)
        if not picked:
            raise Invalid("본부에 팀이 없어요. 먼저 팀을 본부에 넣어 주세요.")
        if any(o not in teams for o in picked):
            raise Invalid("이 본부의 팀만 참여할 수 있어요.")
        if len(picked) > MAX_TEAMS:
            raise Invalid(f"참여 팀은 {MAX_TEAMS}팀까지 고를 수 있어요.")
        return cls(
            division_id=division_id,
            title=_text(title, "제목", MAX_TITLE),
            body=_text(body, "설명", MAX_BODY, required=False),
            office_ids=picked,
            priority=priority,
        )

    # ---------- the meeting ----------

    def start_meeting(self, head_id: int, head_office_id: int, note: str = "") -> None:
        """📋 본부 처리, or 🔁 다시 회의 (after the split was proposed, or after the meeting failed)."""
        again = self.status is DivisionStatus.SPLIT_READY or (
            self.status is DivisionStatus.FAILED and self.failed_in == "meeting"
        )
        if self.status is not DivisionStatus.OPEN and not again:
            raise Conflict("지금은 본부 회의를 열 수 없어요.")
        self._memo(note)
        self.head_id, self.head_office_id = head_id, head_office_id
        self.status, self.split, self.failure, self.failed_in = DivisionStatus.MEETING, None, None, None
        self.meetings += 1
        self._touch()

    def split_made(self, split: Split) -> None:
        self._require(DivisionStatus.MEETING)
        self.split, self.status = split, DivisionStatus.SPLIT_READY
        self._touch()

    def revise_split(self, split: Split) -> None:
        self._require(DivisionStatus.SPLIT_READY)
        self.split = split
        self._touch()

    def ensure_split_seen(self, key: str) -> Split:
        self._require(DivisionStatus.SPLIT_READY)
        if self.split is None:
            raise Conflict("나누기 안을 읽을 수 없어요. 다시 회의해 주세요.")
        if key != self.split.key:
            raise Conflict("나누기 안이 그사이 바뀌었어요. 바뀐 안을 확인한 뒤 다시 눌러 주세요.")
        return self.split

    def approve_split(self) -> None:
        """▶ 나누기: the parts become team issues (those that may start now, at once)."""
        self._require(DivisionStatus.SPLIT_READY)
        if self.split is None:
            raise Conflict("나누기 안을 읽을 수 없어요. 다시 회의해 주세요.")
        self.part_issues = [None] * len(self.split.parts)
        self.skipped, self.forced = [], []
        self.status = DivisionStatus.RUNNING
        self._touch()

    # ---------- the parts ----------

    def part_started(self, index: int, issue_id: int) -> None:
        self._require(DivisionStatus.RUNNING)
        if not 0 <= index < len(self.part_issues) or self.part_issues[index] is not None:
            raise Conflict("이미 시작한 몫이에요.")
        self.part_issues[index] = issue_id
        self._touch()

    def _part(self, index: int) -> None:
        self._require(DivisionStatus.RUNNING)
        if self.split is None or not 0 <= index < len(self.split.parts):
            raise Invalid("없는 몫이에요.")
        if self.part_issues[index] is not None or index in self.skipped:
            raise Conflict("이미 시작했거나 건너뛴 몫이에요.")

    def force(self, index: int) -> None:
        """▶ 그래도 시작: an earlier part ended without being done; the owner starts this one anyway."""
        self._part(index)
        if index not in self.forced:
            self.forced = [*self.forced, index]
        self._touch()

    def skip(self, index: int) -> None:
        """건너뛰기: the owner won't run this part (it goes into the report as not done)."""
        self._part(index)
        self.skipped = [*self.skipped, index]
        self._touch()

    # ---------- putting it together ----------

    @property
    def collect_step(self) -> int:
        return COLLECT_STEP + self.collects

    def start_collect(self, head_id: int, head_office_id: int, note: str = "", again: bool = False) -> None:
        """Every part ended (from RUNNING), or 🔁 다시 모으기 (`again`: after the report, or after it failed)."""
        if again:
            if not (
                self.status is DivisionStatus.REVIEW
                or (self.status is DivisionStatus.FAILED and self.failed_in == "collect")
            ):
                raise Conflict("보고가 나온 뒤(또는 보고에 실패한 뒤)에만 다시 모을 수 있어요.")
        elif self.status is not DivisionStatus.RUNNING:
            raise Conflict("지금은 보고를 모을 수 없어요.")
        self._memo(note)
        self.head_id, self.head_office_id = head_id, head_office_id
        self.status, self.report, self.failure, self.failed_in = DivisionStatus.COLLECTING, None, None, None
        self.collects += 1
        self._touch()

    def collected(self, report: str) -> None:
        self._require(DivisionStatus.COLLECTING)
        self.report = clip(plain(report).strip() or "보고 없이 끝났어요.", MAX_REPORT)
        self.status = DivisionStatus.REVIEW
        self._touch()

    def finish(self) -> None:
        self._require(DivisionStatus.REVIEW)
        self.status = DivisionStatus.DONE
        self._touch()

    def fail(self, reason: str) -> None:
        if self.status is DivisionStatus.MEETING:
            self.failed_in = "meeting"
        elif self.status is DivisionStatus.COLLECTING:
            self.failed_in = "collect"
        else:
            raise Conflict("이 단계에서는 실패로 바꿀 수 없어요.")
        self.status, self.failure = DivisionStatus.FAILED, clip(reason, 500)
        self._touch()

    def close(self) -> DivisionStatus:
        if self.status in FINAL:
            raise Conflict("이미 끝난 본부 이슈예요.")
        before, self.status = self.status, DivisionStatus.CLOSED
        self._touch()
        return before

    @property
    def is_active(self) -> bool:
        """A turn of the head or the leads is running or waiting (the teams' own work is their issues')."""
        return self.status in (DivisionStatus.MEETING, DivisionStatus.COLLECTING)

    def _memo(self, note: str) -> None:
        note = _text(note, "메모", MAX_NOTE, required=False)
        if note:
            if len(self.notes) >= MAX_NOTES:
                raise Conflict(f"메모는 {MAX_NOTES}개까지예요.")
            self.notes = [*self.notes, note]

    def _require(self, status: DivisionStatus) -> None:
        if self.status is not status:
            raise Conflict("지금 단계에서는 할 수 없는 일이에요.")

    def _touch(self) -> None:
        self.updated_at = utcnow()


@dataclass
class DivisionNote:
    """Child of DivisionIssue: one thing said in a division meeting. Agent output: stored clipped, shown as text."""

    division_issue_id: int
    speaker_id: int
    office_id: int  # the speaker's team (each lead talks from their own office)
    kind: str  # "open" | "opinion" | "close"
    text: str
    meeting: int = 1
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)

    @classmethod
    def said(cls, issue: DivisionIssue, speaker_id: int, office_id: int, kind: str, text: str) -> DivisionNote:
        return cls(issue.id or 0, speaker_id, office_id, kind, clip(plain(text).strip(), MAX_SPEECH), issue.meetings)
