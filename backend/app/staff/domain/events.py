from __future__ import annotations

from dataclasses import dataclass

from ...shared.domain import DomainEvent
from .employee import Employee


@dataclass(frozen=True, kw_only=True)
class EmployeeChanged(DomainEvent):
    """Hired, edited, or changed status. Carries a snapshot for live views."""

    employee: Employee


@dataclass(frozen=True, kw_only=True)
class EmployeeRemoved(DomainEvent):
    employee_id: int
    office_id: int
