"""🔗 이어 달리기: steps the owner wrote (who, what), run one after another in one office.

Each step's work order is the owner's own words. The previous step's result goes along to the next one only as a
data block (`meeting_brief.relay_prompt`), so an agent's output can never change who runs next or what they are
told to do. Pure Python."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum
from typing import Optional

from ...shared.domain import Conflict, Invalid, utcnow
from ...shared.prompt_blocks import visible_text

MIN_RELAY_STEPS = 2
MAX_RELAY_STEPS = 5
MAX_RELAY_PROMPT = 4000
MAX_RELAY_TITLE = 80
MAX_FAILURE = 300


class RelayStatus(str, Enum):
    RUNNING = "running"  # the current step is queued or working
    WAITING = "waiting"  # the current step is done; the owner looks at it before handing off
    DONE = "done"
    FAILED = "failed"  # the current step failed or its employee left: the owner may retry that step
    CANCELLED = "cancelled"

    @property
    def is_active(self) -> bool:
        return self in (RelayStatus.RUNNING, RelayStatus.WAITING)


@dataclass(frozen=True)
class RelayStep:
    employee_id: int
    prompt: str

    @classmethod
    def of(cls, employee_id: int, prompt: str) -> RelayStep:
        text = visible_text(prompt).strip()
        if not text:
            raise Invalid("단계마다 할 일을 적어 주세요.")
        if len(text) > MAX_RELAY_PROMPT:
            raise Invalid(f"단계의 할 일은 {MAX_RELAY_PROMPT}자까지 적을 수 있어요.")
        return cls(employee_id, text)


def _title(title: str, steps: tuple[RelayStep, ...]) -> str:
    text = " ".join(visible_text(title).split())
    if len(text) > MAX_RELAY_TITLE:
        raise Invalid(f"제목은 {MAX_RELAY_TITLE}자까지 적을 수 있어요.")
    if text:
        return text
    first = " ".join(steps[0].prompt.split())
    return first if len(first) <= 30 else first[:29] + "…"


@dataclass
class Relay:
    """Aggregate root: one relay, from the start to the last step's finish."""

    office_id: int
    title: str
    steps: tuple[RelayStep, ...]
    confirm_each: bool = False
    status: RelayStatus = RelayStatus.RUNNING
    at: int = 0  # the current step (0-based)
    failure: Optional[str] = None
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)
    updated_at: datetime = field(default_factory=utcnow)

    @classmethod
    def start(
        cls, office_id: int, title: str, steps: Iterable[RelayStep], confirm_each: bool, members: set[int]
    ) -> Relay:
        """`members`: who works in this office now. Every step's employee must be one of them."""
        steps = tuple(steps)
        if not MIN_RELAY_STEPS <= len(steps) <= MAX_RELAY_STEPS:
            raise Invalid(f"단계는 {MIN_RELAY_STEPS}~{MAX_RELAY_STEPS}개로 정해 주세요.")
        if any(s.employee_id not in members for s in steps):
            raise Invalid("이 사무실에 없는 직원이 단계에 있어요.")
        return cls(office_id=office_id, title=_title(title, steps), steps=steps, confirm_each=confirm_each)

    @property
    def step(self) -> RelayStep:
        return self.steps[self.at]

    @property
    def is_last(self) -> bool:
        return self.at == len(self.steps) - 1

    def is_current(self, step: Optional[int]) -> bool:
        return step == self.at

    def still_to_run(self) -> set[int]:
        """Employees of the steps not done yet (waiting: the current step is done already)."""
        start = self.at + 1 if self.status is RelayStatus.WAITING else self.at
        return {s.employee_id for s in self.steps[start:]}

    # ---------- the run ----------

    def step_done(self) -> bool:
        """The current step finished well. True if the next step should start now."""
        self._require(RelayStatus.RUNNING)
        if self.is_last:
            self.status = RelayStatus.DONE
        elif self.confirm_each:
            self.status = RelayStatus.WAITING
        else:
            self.at += 1
        self._touch()
        return self.status is RelayStatus.RUNNING

    def hand_off(self) -> None:
        """▶ 넘기기: the owner looked at the result and lets the next step start."""
        self._require(RelayStatus.WAITING, "결과를 확인하고 넘길 차례가 아니에요.")
        self.at += 1
        self.status = RelayStatus.RUNNING
        self._touch()

    def step_failed(self, reason: str) -> None:
        self._require(RelayStatus.RUNNING)
        self._stop(reason)

    def member_left(self, reason: str) -> None:
        """Someone who still has a step to run left the office: the relay can't go on as written."""
        if not self.status.is_active:
            raise Conflict("이미 멈춘 이어 달리기예요.")
        if self.status is RelayStatus.WAITING:
            self.at += 1  # the current step was done: a retry starts at the next one, with that result
        self._stop(reason)

    def retry(self, members: set[int]) -> None:
        """🔁 이 단계부터 다시: run the current step again (everyone still to run must still work here)."""
        self._require(RelayStatus.FAILED, "멈춘 이어 달리기만 다시 할 수 있어요.")
        if not self.still_to_run() <= members:
            raise Conflict("남은 단계의 직원이 사무실에 없어요. 🔁 다시 달리기로 단계를 고쳐 새로 출발해 주세요.")
        self.status, self.failure = RelayStatus.RUNNING, None
        self._touch()

    def cancel(self) -> None:
        if self.status in (RelayStatus.DONE, RelayStatus.CANCELLED):
            raise Conflict("이미 끝난 이어 달리기예요.")
        self.status = RelayStatus.CANCELLED
        self._touch()

    # ---------- helpers ----------

    def _stop(self, reason: str) -> None:
        reason = " ".join(reason.split())
        self.status = RelayStatus.FAILED
        self.failure = reason if len(reason) <= MAX_FAILURE else reason[: MAX_FAILURE - 1] + "…"
        self._touch()

    def _require(self, status: RelayStatus, message: str = "") -> None:
        if self.status is not status:
            raise Conflict(message or f"이어 달리기 상태가 '{self.status.value}'라서 할 수 없어요.")

    def _touch(self) -> None:
        self.updated_at = utcnow()
