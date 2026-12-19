from __future__ import annotations

from dataclasses import dataclass

from ...shared.domain import DomainEvent
from .employee import Employee
from .role_card import RoleCard


@dataclass(frozen=True, kw_only=True)
class EmployeeChanged(DomainEvent):
    """Hired, edited, or changed status. Carries a snapshot for live views."""

    employee: Employee


@dataclass(frozen=True, kw_only=True)
class EmployeeRemoved(DomainEvent):
    employee_id: int
    office_id: int


@dataclass(frozen=True, kw_only=True)
class RoleCardChanged(DomainEvent):
    """A 📇 role card was made or edited."""

    card: RoleCard


@dataclass(frozen=True, kw_only=True)
class RoleCardRemoved(DomainEvent):
    card_id: int
