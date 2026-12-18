from __future__ import annotations

from dataclasses import dataclass

from ...shared.domain import DomainEvent


@dataclass(frozen=True, kw_only=True)
class OfficeClosed(DomainEvent):
    office_id: int
