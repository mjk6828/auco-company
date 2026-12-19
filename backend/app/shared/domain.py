"""Shared kernel: base classes every bounded context builds on. Pure Python."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Optional


def utcnow() -> datetime:
    return datetime.now(UTC)


def iso(dt: Optional[datetime]) -> Optional[str]:
    """UTC ISO-8601 with a trailing Z. SQLite hands back naive datetimes; they are UTC."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC).isoformat().replace("+00:00", "Z")


class DomainError(Exception):
    """A business rule was violated. `message` is shown to the user as-is (Korean)."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class NotFound(DomainError):
    pass


class Conflict(DomainError):
    """The request is valid but the current state does not allow it."""


class Invalid(DomainError):
    """The input breaks an invariant (bad value)."""


class Unavailable(DomainError):
    """Something outside the app (the claude CLI) did not give an answer. Trying again may work."""


@dataclass(frozen=True, kw_only=True)
class DomainEvent:
    occurred_at: datetime = field(default_factory=utcnow)
