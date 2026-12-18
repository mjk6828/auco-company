from __future__ import annotations

from typing import Optional, Protocol

from .employee import Employee


class EmployeeRepository(Protocol):
    def get(self, employee_id: int) -> Optional[Employee]: ...
    def list_by_office(self, office_id: int) -> list[Employee]: ...
    def list_all(self) -> list[Employee]: ...
    def add(self, employee: Employee) -> Employee: ...
    def save(self, employee: Employee) -> None: ...
    def delete(self, employee_id: int) -> None: ...


class SkillLibrary(Protocol):
    """What the staff context needs from the skill context."""

    def usable(self, skill_ids: list[int]) -> set[int]:
        """Those of `skill_ids` that are reviewed and in use."""
        ...


class OfficeDirectory(Protocol):
    """What the staff context needs from the office context."""

    def exists(self, office_id: int) -> bool: ...
