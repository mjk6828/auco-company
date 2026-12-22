"""💰 사용량: how much each claude process used (`docs/specs/2026-12-22-usage.md`).

One `UsageRecord` per claude process, whatever ran it (a task, a meeting turn, a ✨ draft, a 🔀 path pick). The
numbers come from the CLI's stream-json, which we do not trust either: every value is range-checked here and a
bad one is dropped (None), never guessed. Nothing of the prompt or the answer is kept, only numbers, ids and the
model's name.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import UTC, datetime
from enum import Enum
from typing import Any, Optional

from ...shared.domain import utcnow
from .task import TaskKind

MAX_TOKENS = 100_000_000  # one process using more than this is a broken number
MAX_COST_USD = 1_000.0
MAX_DURATION_MS = 7 * 24 * 3600 * 1000
MAX_TURNS = 100_000
_MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,59}")


class UsageKind(str, Enum):
    ORDER = "order"  # 📝 지시
    ROUTINE = "routine"  # 🔁 기본 업무
    MEETING = "meeting"  # 💬 회의 (issue and division meetings: open, opinion, close)
    ISSUE = "issue"  # 📌 이슈 업무
    REPORT = "report"  # 📥 보고 (lead's and head's report)
    RECIPE = "recipe"  # 📋 레시피 단계
    PATH = "path"  # 🔀 길 고르기
    DRAFT = "draft"  # ✨ AI 초안 (recipe draft, 💬 revise, role card, kit)

    @staticmethod
    def of_task(kind: TaskKind) -> UsageKind:
        return _OF_TASK[kind]


_OF_TASK = {
    TaskKind.ORDER: UsageKind.ORDER,
    TaskKind.ROUTINE: UsageKind.ROUTINE,
    TaskKind.MEETING_OPEN: UsageKind.MEETING,
    TaskKind.MEETING_OPINION: UsageKind.MEETING,
    TaskKind.MEETING_CLOSE: UsageKind.MEETING,
    TaskKind.ISSUE: UsageKind.ISSUE,
    TaskKind.REPORT: UsageKind.REPORT,
    TaskKind.WORKFLOW: UsageKind.RECIPE,
    TaskKind.DIVISION_OPEN: UsageKind.MEETING,
    TaskKind.DIVISION_OPINION: UsageKind.MEETING,
    TaskKind.DIVISION_CLOSE: UsageKind.MEETING,
    TaskKind.DIVISION_REPORT: UsageKind.REPORT,
}


@dataclass(frozen=True)
class UsageTag:
    """Where a claude process came from: what the record is counted under."""

    kind: UsageKind
    office_id: Optional[int] = None
    employee_id: Optional[int] = None
    task_id: Optional[int] = None
    run_id: Optional[int] = None
    workflow_id: Optional[int] = None
    issue_id: Optional[int] = None
    division_issue_id: Optional[int] = None


@dataclass(frozen=True)
class UsageNumbers:
    """What one claude process used. `exact`: read from its final result line; False when it was stopped before
    that line, so the tokens are what its messages had reported so far ("at least") and there is no cost."""

    model: Optional[str] = None
    input_tokens: Optional[int] = None
    output_tokens: Optional[int] = None
    cache_read_tokens: Optional[int] = None
    cache_write_tokens: Optional[int] = None
    cost_usd: Optional[float] = None
    duration_ms: Optional[int] = None
    turns: Optional[int] = None
    exact: bool = True

    @property
    def empty(self) -> bool:
        return self.cost_usd is None and not any(
            (self.input_tokens, self.output_tokens, self.cache_read_tokens, self.cache_write_tokens)
        )


@dataclass
class UsageRecord:
    tag: UsageTag
    numbers: UsageNumbers
    at: datetime = field(default_factory=utcnow)
    id: Optional[int] = None


# ---------- reading the CLI's numbers (untrusted) ----------


def count(value: Any, top: int = MAX_TOKENS) -> Optional[int]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if value != value or value < 0 or value > top:  # NaN, negative, absurd
        return None
    return int(value)


def money(value: Any) -> Optional[float]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if value != value or value < 0 or value > MAX_COST_USD:
        return None
    return float(value)


def model_name(value: Any) -> Optional[str]:
    return value if isinstance(value, str) and _MODEL.fullmatch(value) else None


def _tokens(usage: Any) -> tuple[Optional[int], Optional[int], Optional[int], Optional[int]]:
    if not isinstance(usage, dict):
        return None, None, None, None
    return (
        count(usage.get("input_tokens")),
        count(usage.get("output_tokens")),
        count(usage.get("cache_read_input_tokens")),
        count(usage.get("cache_creation_input_tokens")),
    )


def _main_model(final: dict[str, Any], fallback: Optional[str]) -> Optional[str]:
    """The model that cost the most in `modelUsage` (a run may also use a small helper model)."""
    per_model = final.get("modelUsage")
    if isinstance(per_model, dict):
        best: tuple[float, Optional[str]] = (-1.0, None)
        for name, numbers in per_model.items():
            cost = money(numbers.get("costUSD")) if isinstance(numbers, dict) else None
            if model_name(name) and (cost or 0.0) > best[0]:
                best = (cost or 0.0, name)
        if best[1]:
            return best[1]
    return fallback


def from_result(final: dict[str, Any], model: Optional[str] = None) -> UsageNumbers:
    """The final `result` line: the CLI's own totals for the whole process."""
    i, o, r, w = _tokens(final.get("usage"))
    return UsageNumbers(
        model=model_name(_main_model(final, model)),
        input_tokens=i,
        output_tokens=o,
        cache_read_tokens=r,
        cache_write_tokens=w,
        cost_usd=money(final.get("total_cost_usd")),
        duration_ms=count(final.get("duration_ms"), MAX_DURATION_MS),
        turns=count(final.get("num_turns"), MAX_TURNS),
        exact=True,
    )


class PartialUsage:
    """Adds up the `assistant` messages' usage while a process runs, for when it ends without a result line.

    stream-json repeats one message (same id, same usage) once per content block: each id counts once."""

    def __init__(self) -> None:
        self._seen: dict[str, tuple[Optional[int], Optional[int], Optional[int], Optional[int]]] = {}
        self.model: Optional[str] = None

    def add(self, msg: dict[str, Any]) -> None:
        message = msg.get("message")
        if not isinstance(message, dict):
            return
        key = message.get("id")
        key = key if isinstance(key, str) and key else f"#{len(self._seen)}"
        self._seen[key] = _tokens(message.get("usage"))
        self.model = model_name(message.get("model")) or self.model

    def numbers(self, duration_ms: Optional[int] = None) -> Optional[UsageNumbers]:
        if not self._seen:
            return None
        totals = [sum(v[k] or 0 for v in self._seen.values()) for k in range(4)]
        totals = [min(t, MAX_TOKENS) for t in totals]
        return UsageNumbers(
            model=self.model,
            input_tokens=totals[0],
            output_tokens=totals[1],
            cache_read_tokens=totals[2],
            cache_write_tokens=totals[3],
            duration_ms=count(duration_ms, MAX_DURATION_MS),
            turns=len(self._seen),
            exact=False,
        )


# ---------- the subscription's limits (rate_limit_event) ----------


@dataclass(frozen=True)
class LimitWindow:
    name: str  # five_hour | seven_day | … (only short known-looking names are kept)
    used: float  # 0.0 – 1.0
    resets_at: Optional[datetime]


@dataclass(frozen=True)
class SubscriptionLimits:
    """The latest `rate_limit_event` claude reported: how much of each subscription window is used."""

    windows: tuple[LimitWindow, ...]
    seen_at: datetime


_WINDOW = re.compile(r"[a-z][a-z0-9_]{0,29}")


def _when(value: Any) -> Optional[datetime]:
    seconds = count(value, 4_102_444_800)  # up to 2100
    return datetime.fromtimestamp(seconds, tz=UTC) if seconds else None


def read_limits(msg: dict[str, Any]) -> Optional[SubscriptionLimits]:
    info = msg.get("rate_limit_info")
    windows = info.get("unifiedWindows") if isinstance(info, dict) else None
    if not isinstance(windows, dict):
        return None
    out: list[LimitWindow] = []
    for name, w in list(windows.items())[:5]:
        if not isinstance(name, str) or not _WINDOW.fullmatch(name) or not isinstance(w, dict):
            continue
        used = w.get("utilization")
        if isinstance(used, bool) or not isinstance(used, (int, float)) or used != used or not 0 <= used <= 1.5:
            continue
        out.append(LimitWindow(name, min(float(used), 1.0), _when(w.get("resetsAt"))))
    return SubscriptionLimits(tuple(out), utcnow()) if out else None
