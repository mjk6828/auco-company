"""Approval requests: an employee asks the owner before running a tool that needs permission."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from enum import Enum
from pathlib import PurePath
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

# "Always allow" is only offered when the saved rule can match nothing broader than the one command the owner saw.
# It is an exact-match rule, so the bar is: no claude rule syntax, no shell plumbing, nothing destructive.
# These commands can still be approved once.
_RULE_SYNTAX = re.compile(r"[()*,\\]|:\*")  # parentheses, wildcards, list separators, escapes in rule syntax
_SHELL_PLUMBING = re.compile(r";|&|\||`|\$\(|\$\{|>|<")  # chaining, background (`&`), pipes, substitution, redirects
_RISKY = [
    re.compile(p)
    for p in (
        r"\brm\b",
        r"\bsudo\b|\bsu\b|\bdoas\b",
        r"\bgit\b.*\bpush\b",
        r"\bgit\b.*\breset\b.*--hard",
        r"\bgit\b.*\bclean\b",
        r"\b(curl|wget)\b",
        r"\b(ba|z|da|k)?sh\s+-c\b|\beval\b|\bexec\b|\bxargs\b|\benv\b",
        r"\bfind\b.*-(delete|exec)",
        r"\bchmod\b|\bchown\b|\bmkfs\b|\bdd\b|\bshred\b|\btruncate\b",
        r"\b(kill|pkill|killall)\b",
    )
]
REMEMBERABLE_TOOLS = frozenset({"WebSearch"})  # whole-tool rules: only tools that can not change anything


def is_risky(command: str) -> bool:
    return any(p.search(command) for p in _RISKY)


def _plain(text: str) -> bool:
    """One line of printable characters (no NUL, CR, U+2028 … that could hide or split what the owner saw)."""
    return bool(text) and text.isprintable()


def bash_rule(command: str) -> Optional[str]:
    exact = command.strip()
    if not _plain(exact) or len(exact) > 300 or exact.startswith("-"):
        return None
    if _RULE_SYNTAX.search(exact) or _SHELL_PLUMBING.search(exact) or is_risky(exact):
        return None
    return f"Bash({exact})"


def webfetch_rule(url: str) -> Optional[str]:
    if not _plain(url) or "\\" in url:
        return None
    try:
        parts = urlparse(url)
    except ValueError:
        return None
    host = (parts.hostname or "").lower()
    if parts.scheme not in ("http", "https") or "@" in parts.netloc:
        return None
    labels = host.split(".")
    if len(labels) < 2 or any(not re.fullmatch(r"[a-z0-9]([a-z0-9-]*[a-z0-9])?", label) for label in labels):
        return None  # also refuses localhost, empty labels ("a..b") and leading "-"
    if all(label.isdigit() for label in labels):
        return None  # IP address: local network, not a site
    return f"WebFetch(domain:{host})"


def _clip(text: str, n: int) -> str:
    return text if len(text) <= n else text[: n - 1] + "…"


def _one_line(text: str, n: int) -> str:
    return _clip(" ".join(text.split()), n)


@dataclass(frozen=True)
class Described:
    summary: str  # one line for bubbles and the diary
    detail: str  # what the owner reads before deciding
    rule: Optional[str]  # the "always allow" rule this would become, None when it must not
    plain: str = ""  # 📋 쉬운 말: one line anyone can judge (names in it come from the agent: text only)


FILE_TOOLS = ("Write", "Edit", "MultiEdit", "NotebookEdit")
READ_TOOLS = ("Read", "Glob", "Grep", "NotebookRead", "LS")
RUN_PLAIN = "컴퓨터에서 명령을 실행하려고 해요. 개발을 잘 모르겠다면 거절해도 괜찮아요."
RISKY_PLAIN = "⚠️ 파일을 지우거나 인터넷에서 받는 것처럼 조심해야 하는 명령이에요. "


ODD_URL_PLAIN = "주소가 이상해서 어느 사이트인지 알기 어려운 글을 읽으려고 해요. 잘 모르겠다면 거절해도 괜찮아요."
OUTSIDE_PLAIN = " ⚠️ 사무실 폴더 밖의 파일이에요. 잘 모르겠다면 거절해도 괜찮아요."
MAX_HOST_SHOWN = 60


def _name(text: str, n: int) -> str:
    """A name from the agent's input for the plain line: printable characters only (no bidi or zero-width tricks),
    one line, no quotes to break out of, clipped."""
    shown = "".join(c if c.isprintable() else " " for c in text)
    return _one_line(shown.replace('"', "'"), n)


def _site(url: str) -> Optional[str]:
    """The site a person can trust to be the one fetched: only for a plain http(s) address that also passes the
    "always allow" check (no backslash, no user@, ASCII labels, not an IP). The end of a long name is kept: that is
    where the real domain is."""
    rule = webfetch_rule(url)
    if rule is None:
        return None
    host = rule[len("WebFetch(domain:") : -1]
    return host if len(host) <= MAX_HOST_SHOWN else "…" + host[-MAX_HOST_SHOWN:]


def _inside(path: str, workdir: Optional[str]) -> bool:
    """Whether a file the agent names is inside the office folder (relative paths count from there)."""
    if workdir is None:
        return True  # nothing to compare with: say nothing rather than warn wrongly
    base = PurePath(workdir)
    full = PurePath(path) if PurePath(path).is_absolute() else base / path
    parts: list[str] = []
    for p in full.parts:
        if p == "..":
            if len(parts) > 1:
                parts.pop()
        elif p != ".":
            parts.append(p)
    return PurePath(*parts).is_relative_to(base) if parts else False


def plain(tool: str, tool_input: dict[str, Any], workdir: Optional[str] = None) -> str:
    """📋 쉬운 말 승인: what the employee wants to do, in words for someone who doesn't code."""
    if tool == "WebSearch":
        return f'인터넷에서 "{_name(str(tool_input.get("query", "")), 60)}"을(를) 검색하려고 해요.'
    if tool == "WebFetch":
        site = _site(str(tool_input.get("url", "")))
        return f"{site} 사이트의 글을 읽으려고 해요." if site else ODD_URL_PLAIN
    if tool in FILE_TOOLS:
        path = str(tool_input.get("file_path") or tool_input.get("notebook_path") or "")
        name = PurePath(path).name if path else ""
        line = f"{_name(name, 80)} 파일을 만들거나 고치려고 해요." if name else "파일을 만들거나 고치려고 해요."
        return line if not path or _inside(path, workdir) else line + OUTSIDE_PLAIN
    if tool in READ_TOOLS:
        path = str(tool_input.get("file_path") or tool_input.get("notebook_path") or tool_input.get("path") or "")
        name = PurePath(path).name if path else ""
        line = f"{_name(name, 80)}을(를) 읽으려고 해요." if name else "파일을 찾거나 읽으려고 해요."
        return line if not path or _inside(path, workdir) else line + OUTSIDE_PLAIN
    if tool == "Bash":
        command = str(tool_input.get("command", ""))
        return (RISKY_PLAIN if is_risky(command) else "") + RUN_PLAIN
    return f"{_name(tool, 60)} 도구를 쓰려고 해요."


def describe(tool: str, tool_input: dict[str, Any], workdir: Optional[str] = None) -> Described:
    """Domain service: turn a tool call into something a person can judge. Never executes or interprets it."""
    easy = plain(tool, tool_input, workdir)
    if tool == "Bash":
        command = str(tool_input.get("command", ""))
        return Described(f"Bash: {_one_line(command, 160)}", _clip(command, MAX_DETAIL), bash_rule(command), easy)
    if tool == "WebFetch":
        url = str(tool_input.get("url", ""))
        return Described(f"WebFetch: {_one_line(url, 160)}", _clip(url, MAX_DETAIL), webfetch_rule(url), easy)
    if tool in FILE_TOOLS:
        path = str(tool_input.get("file_path") or tool_input.get("notebook_path") or "")
        body = json.dumps(
            {k: v for k, v in tool_input.items() if k not in ("file_path", "notebook_path")},
            ensure_ascii=False,
            default=str,
        )
        # file edits: allow them all with the "파일 수정 허용" permission instead of one rule per file
        return Described(f"{tool}: {_one_line(path, 160)}", _clip(f"{path}\n\n{body}", MAX_DETAIL), None, easy)
    text = json.dumps(tool_input, ensure_ascii=False, default=str)
    rule = tool if tool in REMEMBERABLE_TOOLS else None
    return Described(f"{tool}: {_one_line(text, 160)}", _clip(text, MAX_DETAIL), rule, easy)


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
    plain: str = ""  # 📋 쉬운 말 (empty for requests saved before it existed)
    # 🔑 a recipe step's request: its run, step and the step's name when asked ("3. 토리"); None / "" otherwise
    run_id: Optional[int] = None
    node_id: Optional[str] = None
    step_name: str = ""
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)
    decided_at: Optional[datetime] = None

    @classmethod
    def ask(  # noqa: PLR0913
        cls,
        *,
        task_id: int,
        employee_id: int,
        office_id: int,
        tool: str,
        tool_input: dict[str, Any],
        wait: timedelta,
        workdir: Optional[str] = None,
        run_id: Optional[int] = None,
        node_id: Optional[str] = None,
        step_name: str = "",
    ) -> ApprovalRequest:
        d = describe(tool, tool_input, workdir)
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
            plain=d.plain,
            run_id=run_id if node_id is not None else None,
            node_id=node_id if run_id is not None else None,
            step_name=step_name if run_id is not None and node_id is not None else "",
            expires_at=now + wait,
            created_at=now,
        )

    def seconds_left(self, now: datetime) -> float:
        """Time until it expires (never negative). Stored times come back without a zone: they are UTC."""
        expires = self.expires_at if self.expires_at.tzinfo else self.expires_at.replace(tzinfo=UTC)
        return max((expires - now).total_seconds(), 0.0)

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
    def command(self) -> Optional[str]:
        """A shell request's command as asked (None for other tools, or when it was too long to keep whole)."""
        if self.tool != "Bash" or len(self.detail) >= MAX_DETAIL:
            return None
        return self.detail

    @property
    def url(self) -> Optional[str]:
        """A web page request's address as asked (None for other tools, or when it was too long to keep whole)."""
        if self.tool != "WebFetch" or len(self.detail) >= MAX_DETAIL:
            return None
        return self.detail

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
