from __future__ import annotations

from dataclasses import dataclass

from ...shared.domain import DomainEvent


@dataclass(frozen=True, kw_only=True)
class OfficeClosed(DomainEvent):
    office_id: int


@dataclass(frozen=True, kw_only=True)
class DivisionRemoved(DomainEvent):
    """🏢 a division was deleted (its offices stay, ungrouped)."""

    division_id: int
