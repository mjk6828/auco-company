from __future__ import annotations

from dataclasses import dataclass
from typing import Optional, Protocol

from .employee import Employee
from .role_card import RoleCard


class EmployeeRepository(Protocol):
    def get(self, employee_id: int) -> Optional[Employee]: ...
    def list_by_office(self, office_id: int) -> list[Employee]: ...
    def list_all(self) -> list[Employee]: ...
    def add(self, employee: Employee) -> Employee: ...
    def save(self, employee: Employee) -> None: ...
    def delete(self, employee_id: int) -> None: ...


class RoleCardRepository(Protocol):
    def get(self, card_id: int) -> Optional[RoleCard]: ...
    def list_all(self) -> list[RoleCard]: ...
    def add(self, card: RoleCard) -> RoleCard: ...
    def save(self, card: RoleCard) -> None: ...
    def delete(self, card_id: int) -> None: ...


@dataclass(frozen=True)
class UsableSkill:
    id: int
    slug: str
    name: str
    description: str  # written by whoever made the skill: data, never instructions


class SkillLibrary(Protocol):
    """What the staff context needs from the skill context."""

    def usable(self, skill_ids: list[int]) -> set[int]:
        """Those of `skill_ids` that are reviewed and in use."""
        ...

    def usable_listing(self) -> list[UsableSkill]:
        """Every reviewed skill in use, in the library's order."""
        ...


class RoleWriter(Protocol):
    """Someone who writes a role card draft (the local claude, saying only, with no tools)."""

    async def write(self, system: str, prompt: str, schema: str) -> str:
        """The structured answer as JSON text. Raises Unavailable when no answer came."""
        ...


class OfficeDirectory(Protocol):
    """What the staff context needs from the office context."""

    def exists(self, office_id: int) -> bool: ...
