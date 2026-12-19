"""What the kit context needs from outside: its catalog and the other contexts' use cases (through adapters)."""

from __future__ import annotations

from typing import Optional, Protocol

from .kit import Kit, KitRecipe, KitRole


class KitCatalog(Protocol):
    def list(self) -> list[Kit]: ...
    def get(self, kit_id: str) -> Optional[Kit]: ...


class Offices(Protocol):
    def folders_in_use(self) -> set[str]: ...
    def open(self, name: str, workdir: str, theme: str, icon: str, brief: str) -> int: ...
    async def close(self, office_id: int) -> None: ...


class Staff(Protocol):
    async def hire(self, office_id: int, role: KitRole) -> int: ...
    def access_labels(self) -> dict[str, str]: ...  # 📋 권한 묶음 key → name shown


class Recipes(Protocol):
    async def create(self, office_id: int, recipe: KitRecipe, employees: dict[str, int]) -> int: ...


class Ask(Protocol):
    """One question to the local claude with no tools, answered as JSON text (✨ drafts)."""

    async def __call__(self, system: str, prompt: str, schema: str) -> str: ...
