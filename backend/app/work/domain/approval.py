"""Approval requests: an employee asks the owner before running a tool that needs permission."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from enum import Enum
from typing import Any, Optional
from urllib.parse import urlparse

from ...shared.domain import Conflict, Invalid, utcnow

MAX_DETAIL = 4000
MAX_PER_TASK = 30  # one run asking more than this is stuck in a loop: refuse the rest
RETRY_WINDOW = timedelta(minutes=5)  # same request refused this recently → refuse again without asking

DENIED_MESSAGE = "사용자가 거절했어요. 다른 방법을 찾거나, 할 수 없으면 그렇게 보고해 주세요."
EXPIRED_MESSAGE = "사용자가 제때 응답하지 않아 거절됐어요. 다른 방법을 찾거나 보고해 주세요."
CANCELLED_MESSAGE = "업무가 끝나거나 취소되어 승인 요청이 닫혔어요."
REPEAT_MESSAGE = "방금 거절된 것과 같은 요청이에요. 같은 일을 다시 시도하지 말고 다른 방법을 찾거나 보고해 주세요."
TOO_MANY_MESSAGE = "이 업무에서 승인 요청이 너무 많아요. 지금까지 한 일을 보고해 주세요."

# Commands that must never become an "always allow" rule (they still can be approved once).
_RISKY = [
    re.compile(p)
    for p in (
        r"\brm\s+(-\w*[rf]\w*\s+)*",
        r"\bsudo\b",
        r"\bgit\s+push\b",
        r"\bgit\s+reset\s+--hard\b",
        r"\b(curl|wget)\b[^|]*\|\s*(ba|z)?sh\b",
        r"\bchmod\b|\bchown\b",
        r"\bmkfs\b|\bdd\s+if=",
        r">\s*/dev/",
    )
]


def is_risky(command: str) -> bool:
    return any(p.search(command) for p in _RISKY)


def _clip(text: str, n: int) -> str:
    return text if len(text) <= n else text[: n - 1] + "…"


def _one_line(text: str, n: int) -> str:
    return _clip(" ".join(text.split()), n)


@dataclass(frozen=True)
class Described:
    summary: str  # one line for bubbles and the diary
    detail: str  # what the owner reads before deciding
    rule: Optional[str]  # the "always allow" rule this would become, None when it must not


def describe(tool: str, tool_input: dict[str, Any]) -> Described:
    """Domain service: turn a tool call into something a person can judge. Never executes or interprets it."""
    if tool == "Bash":
        command = str(tool_input.get("command", ""))
        exact = command.strip()
        safe_rule = exact and "\n" not in exact and len(exact) <= 300 and not is_risky(exact)
        return Described(
            f"Bash: {_one_line(command, 160)}", _clip(command, MAX_DETAIL), f"Bash({exact})" if safe_rule else None
        )
    if tool == "WebFetch":
        url = str(tool_input.get("url", ""))
        host = urlparse(url).hostname or ""
        rule = f"WebFetch(domain:{host})" if re.fullmatch(r"[A-Za-z0-9.-]+", host) else None
        return Described(f"WebFetch: {_one_line(url, 160)}", _clip(url, MAX_DETAIL), rule)
    if tool in ("Write", "Edit", "MultiEdit", "NotebookEdit"):
        path = str(tool_input.get("file_path") or tool_input.get("notebook_path") or "")
        body = json.dumps(
            {k: v for k, v in tool_input.items() if k not in ("file_path", "notebook_path")},
            ensure_ascii=False,
            default=str,
        )
        # file edits: allow them all with the "파일 수정 허용" permission instead of one rule per file
        return Described(f"{tool}: {_one_line(path, 160)}", _clip(f"{path}\n\n{body}", MAX_DETAIL), None)
    text = json.dumps(tool_input, ensure_ascii=False, default=str)
    return Described(
        f"{tool}: {_one_line(text, 160)}", _clip(text, MAX_DETAIL), tool if re.fullmatch(r"\w+", tool) else None
    )


def fingerprint(tool: str, tool_input: dict[str, Any]) -> str:
    """Same tool with the same input → same fingerprint (to spot a retry of something just refused)."""
    raw = json.dumps([tool, tool_input], ensure_ascii=False, sort_keys=True, default=str)
    return hashlib.sha256(raw.encode()).hexdigest()


class ApprovalStatus(str, Enum):
    PENDING = "pending"
    APPROVED = "approved"
    DENIED = "denied"
    EXPIRED = "expired"  # nobody answered in time
    CANCELLED = "cancelled"  # the task ended first


@dataclass
class ApprovalRequest:
    """Aggregate root: one question to the owner. Decided at most once."""

    task_id: int
    employee_id: int
    office_id: int
    tool: str
    summary: str
    detail: str
    rule: Optional[str]
    fingerprint: str
    expires_at: datetime
    status: ApprovalStatus = ApprovalStatus.PENDING
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)
    decided_at: Optional[datetime] = None

    @classmethod
    def ask(
        cls, *, task_id: int, employee_id: int, office_id: int, tool: str, tool_input: dict[str, Any], wait: timedelta
    ) -> ApprovalRequest:
        d = describe(tool, tool_input)
        now = utcnow()
        return cls(
            task_id=task_id,
            employee_id=employee_id,
            office_id=office_id,
            tool=tool,
            summary=d.summary,
            detail=d.detail,
            rule=d.rule,
            fingerprint=fingerprint(tool, tool_input),
            expires_at=now + wait,
            created_at=now,
        )

    @property
    def is_pending(self) -> bool:
        return self.status is ApprovalStatus.PENDING

    def decide(self, allow: bool, remember: bool = False) -> None:
        if not self.is_pending:
            raise Conflict("이미 처리된 승인 요청이에요.")
        if remember and not allow:
            raise Invalid("'항상 허용'은 허용할 때만 고를 수 있어요.")
        if remember and self.rule is None:
            raise Invalid("이 요청은 '항상 허용'으로 저장할 수 없어요. 한 번만 허용해 주세요.")
        self._close(ApprovalStatus.APPROVED if allow else ApprovalStatus.DENIED)

    def expire(self) -> bool:
        return self._close_if_pending(ApprovalStatus.EXPIRED)

    def cancel(self) -> bool:
        return self._close_if_pending(ApprovalStatus.CANCELLED)

    @property
    def allowed(self) -> bool:
        return self.status is ApprovalStatus.APPROVED

    @property
    def message(self) -> str:
        """What the agent is told (for anything but approval)."""
        return {
            ApprovalStatus.DENIED: DENIED_MESSAGE,
            ApprovalStatus.EXPIRED: EXPIRED_MESSAGE,
            ApprovalStatus.CANCELLED: CANCELLED_MESSAGE,
        }.get(self.status, "")

    def _close_if_pending(self, status: ApprovalStatus) -> bool:
        if not self.is_pending:
            return False
        self._close(status)
        return True

    def _close(self, status: ApprovalStatus) -> None:
        self.status, self.decided_at = status, utcnow()
