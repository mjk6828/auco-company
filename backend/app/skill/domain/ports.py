from __future__ import annotations

from dataclasses import dataclass
from typing import Optional, Protocol

from .bundle import Bundle, BundleFile
from .skill import Skill, SourceKind


class SkillRepository(Protocol):
    def get(self, skill_id: int) -> Optional[Skill]: ...
    def list_all(self) -> list[Skill]: ...
    def slugs(self) -> set[str]: ...
    def find_by_source(self, kind: SourceKind, location: str) -> Optional[Skill]: ...
    def add(self, skill: Skill) -> Skill: ...
    def save(self, skill: Skill) -> None: ...
    def delete(self, skill_id: int) -> None: ...


@dataclass(frozen=True)
class StoredFile:
    path: str
    size: int
    executable: bool


class SkillStore(Protocol):
    """The library's files: one read-only folder per skill version."""

    def put(self, skill_id: int, bundle: Bundle) -> None: ...
    def files(self, skill_id: int, content_hash: str) -> list[StoredFile]: ...
    def read(self, skill_id: int, content_hash: str, path: str) -> bytes: ...
    def verify(self, skill_id: int, content_hash: str) -> bool: ...
    def remove(self, skill_id: int) -> None: ...


@dataclass(frozen=True)
class LocalSkill:
    """A skill already installed on this computer that can be copied into the library."""

    key: str  # opaque id the screen sends back; never a path the user typed
    name: str
    description: str
    origin: str  # where it lives, in words
    location: str  # its folder


class LocalSkillCatalog(Protocol):
    def list(self) -> list[LocalSkill]: ...
    def load(self, key: str) -> tuple[LocalSkill, list[BundleFile]]: ...
