"""⏰ A 🧩 workflow's schedule: on these weekdays at this time (this computer's local time), run the saved picture
with these blank values. A time missed while the app was off is skipped, never caught up. Pure Python.

Only the owner makes schedules (the screen's API): an agent's output never makes or changes one."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta, tzinfo
from datetime import time as clock
from typing import Optional

from ...shared.domain import Invalid, utcnow
from ...shared.prompt_blocks import visible_text
from .workflow import MAX_BLANK_VALUE

MAX_SCHEDULES = 5  # per workflow
STEP_MINUTES = 5
MISSED_AFTER = timedelta(minutes=2)  # a time found later than this (asleep, off) is missed, not run
MAX_NOTE = 200
DAY_NAMES = "월화수목금토일"  # 0 = Monday, as date.weekday()

_AT = re.compile(r"([01][0-9]|2[0-3]):([0-5][0-9])")  # ASCII digits only

MISSED = "놓쳤어요. 그 시각에 앱이 꺼져 있었어요."
BUSY = "앞 실행이 아직 안 끝났어요. 확인을 기다리는 실행은 넘겨 주고, 실패한 실행은 🔁 다시 하거나 ■ 그만해 주세요."


def checked(days: Iterable[int], at: str) -> tuple[frozenset[int], str]:
    """The same checks as the owner's input, for reading a stored row (raises ValueError when it's wrong)."""
    try:
        return _days(days), _at(at)
    except Invalid as e:
        raise ValueError(e.message) from e


def _days(days: Iterable[int]) -> frozenset[int]:
    out = frozenset(days)
    if not out:
        raise Invalid("요일을 하나 이상 골라 주세요.")
    if any(not isinstance(d, int) or isinstance(d, bool) or not 0 <= d <= 6 for d in out):
        raise Invalid("요일이 올바르지 않아요.")
    return out


def _at(at: str) -> str:
    m = _AT.fullmatch(at.strip())
    if not m:
        raise Invalid("시각은 00:00 ~ 23:55 사이로 적어 주세요.")
    if int(m.group(2)) % STEP_MINUTES:
        raise Invalid(f"시각은 {STEP_MINUTES}분 단위로 정해 주세요.")
    return m.group(0)


def _inputs(inputs: Mapping[str, str], blanks: list[str], required: bool) -> dict[str, str]:
    """The values for the picture's blanks now, cleaned (others are dropped). A turned-on schedule needs them all: a
    scheduled run has nobody to ask (a turned-off one may wait for them)."""
    out: dict[str, str] = {}
    for name in blanks:
        value = visible_text(str(inputs.get(name, ""))).strip()
        if not value and not required:
            continue
        if not value:
            raise Invalid(f"빈칸 '{name}'의 값을 채워 주세요. 예약 실행 때는 물어볼 사람이 없어요.")
        if len(value) > MAX_BLANK_VALUE:
            raise Invalid(f"빈칸 '{name}'은(는) {MAX_BLANK_VALUE}자까지 적을 수 있어요.")
        out[name] = value
    return out


def _utc(local: datetime, tz: Optional[tzinfo]) -> Optional[datetime]:
    """A local wall time as UTC; None when that time doesn't exist that day (clocks jumped forward)."""
    aware = local.astimezone() if tz is None else local.replace(tzinfo=tz)  # naive → this computer's zone
    back = aware.astimezone(UTC).astimezone(tz)
    if back.replace(tzinfo=None) != local:
        return None
    return aware.astimezone(UTC)


def next_after(days: frozenset[int], at: str, now: datetime, tz: Optional[tzinfo] = None) -> datetime:
    """The first chosen weekday-and-time strictly after `now` (UTC), in local time (`tz`; None = this computer's)."""
    hour, minute = (int(x) for x in at.split(":"))
    today: date = now.astimezone(tz).date()
    for ahead in range(0, 15):
        day = today + timedelta(days=ahead)
        if day.weekday() not in days:
            continue
        when = _utc(datetime.combine(day, clock(hour, minute)), tz)
        if when is not None and when > now:
            return when
    raise ValueError("no next time")  # unreachable: some chosen weekday comes within two weeks


def days_label(days: frozenset[int]) -> str:
    if len(days) == 7:
        return "매일"
    if days == frozenset(range(5)):
        return "평일"
    if days == frozenset({5, 6}):
        return "주말"
    return "·".join(DAY_NAMES[d] for d in sorted(days))


@dataclass
class Schedule:
    """Aggregate root: one schedule of one workflow."""

    office_id: int
    workflow_id: int
    days: frozenset[int]
    at: str  # "HH:MM", local
    inputs: dict[str, str] = field(default_factory=dict)
    enabled: bool = True
    next_at: Optional[datetime] = None  # UTC; None while turned off
    last_at: Optional[datetime] = None  # the last time it came round (run or not)
    last_run_id: Optional[int] = None  # the run it started then
    last_note: Optional[str] = None  # or why it didn't
    version: int = 1  # bumped by every change: the repository's conditional save checks it
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)
    updated_at: datetime = field(default_factory=utcnow)

    @classmethod
    def create(
        cls,
        office_id: int,
        workflow_id: int,
        days: Iterable[int],
        at: str,
        inputs: Mapping[str, str],
        blanks: list[str],
        enabled: bool,
        now: datetime,
        tz: Optional[tzinfo] = None,
    ) -> Schedule:
        s = cls(office_id=office_id, workflow_id=workflow_id, days=_days(days), at=_at(at))
        s.inputs, s.enabled = _inputs(inputs, blanks, enabled), enabled
        s._plan(now, tz)
        return s

    def change(
        self,
        days: Iterable[int],
        at: str,
        inputs: Mapping[str, str],
        blanks: list[str],
        enabled: bool,
        now: datetime,
        tz: Optional[tzinfo] = None,
    ) -> None:
        self.days, self.at, self.inputs, self.enabled = _days(days), _at(at), _inputs(inputs, blanks, enabled), enabled
        self._plan(now, tz)
        self._touch()

    @property
    def label(self) -> str:
        return f"{days_label(self.days)} {self.at}"

    def due(self, now: datetime) -> bool:
        return self.enabled and self.next_at is not None and self.next_at <= now

    def came_round(self, now: datetime, tz: Optional[tzinfo] = None) -> tuple[datetime, bool]:
        """Its time came: move on to the next time first (so it can't fire twice). Returns that time and whether
        it was missed (found too late to run)."""
        slot = self.next_at
        assert slot is not None
        self.last_at, self.last_run_id, self.last_note = slot, None, None
        self._plan(now, tz)
        self._touch()
        missed = now - slot > MISSED_AFTER
        if missed:
            self.last_note = MISSED
        return slot, missed

    def ran(self, run_id: int) -> None:
        self.last_run_id, self.last_note = run_id, None
        self._touch()

    def skipped(self, why: str) -> None:
        self.last_note = " ".join(why.split())[:MAX_NOTE]
        self._touch()

    def _plan(self, now: datetime, tz: Optional[tzinfo]) -> None:
        self.next_at = next_after(self.days, self.at, now, tz) if self.enabled else None

    def _touch(self) -> None:
        self.version += 1
        self.updated_at = utcnow()
