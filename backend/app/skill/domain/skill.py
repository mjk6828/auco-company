"""The Skill aggregate: one reviewed skill in the app's own library. Pure Python."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum
from typing import Optional

from ...shared.domain import Conflict, Invalid, utcnow
from .bundle import Bundle

SLUG_MAX = 64
_NOT_SLUG = re.compile(r"[^a-z0-9]+")


class SkillStatus(StrEnum):
    PENDING = "pending"  # brought in, not reviewed: no employee can use it
    ACTIVE = "active"
    DISABLED = "disabled"


class SourceKind(StrEnum):
    LOCAL = "local"  # copied from this computer's ~/.claude
    GITHUB = "github"
    ZIP = "zip"


@dataclass(frozen=True)
class SkillSource:
    kind: SourceKind
    location: str  # a path or an address, for display and for "already in the library"
    ref: str = ""  # commit or version it was taken at

    def __post_init__(self) -> None:
        if not self.location or len(self.location) > 500:
            raise Invalid("스킬 출처가 올바르지 않아요.")


def slugify(name: str) -> str:
    """The skill's name inside our plugin (`auco-skills:<slug>`): lowercase letters, digits and dashes."""
    slug = _NOT_SLUG.sub("-", name.lower()).strip("-")[:SLUG_MAX].strip("-")
    return slug or "skill"


def unique_slug(base: str, taken: set[str]) -> str:
    if base not in taken:
        return base
    n = 2
    while True:
        tail = f"-{n}"
        candidate = base[: SLUG_MAX - len(tail)] + tail
        if candidate not in taken:
            return candidate
        n += 1


@dataclass(frozen=True)
class SkillVersion:
    """A newer version found at the source, waiting for review. Employees keep using the current one."""

    content_hash: str
    ref: str
    name: str
    description: str
    has_scripts: bool
    stripped_keys: tuple[str, ...] = ()

    @classmethod
    def of(cls, bundle: Bundle, ref: str) -> SkillVersion:
        d = bundle.doc
        return cls(bundle.content_hash, ref, d.name, d.description, bundle.has_scripts, d.stripped_keys)


@dataclass
class Skill:
    slug: str
    name: str
    description: str
    source: SkillSource
    content_hash: str
    has_scripts: bool
    stripped_keys: list[str] = field(default_factory=list)
    status: SkillStatus = SkillStatus.PENDING
    pending: Optional[SkillVersion] = None
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)
    updated_at: datetime = field(default_factory=utcnow)

    @classmethod
    def bring_in(cls, bundle: Bundle, slug: str, source: SkillSource) -> Skill:
        """Every skill starts waiting for review, wherever it came from."""
        return cls(
            slug=slug,
            name=bundle.doc.name,
            description=bundle.doc.description,
            source=source,
            content_hash=bundle.content_hash,
            has_scripts=bundle.has_scripts,
            stripped_keys=list(bundle.doc.stripped_keys),
        )

    @property
    def usable(self) -> bool:
        return self.status is SkillStatus.ACTIVE

    def approve(self) -> None:
        if self.status is not SkillStatus.PENDING:
            raise Conflict("검토 대기 중인 스킬만 사용하기로 바꿀 수 있어요.")
        self._set(SkillStatus.ACTIVE)

    def disable(self) -> None:
        if self.status is not SkillStatus.ACTIVE:
            raise Conflict("사용 중인 스킬만 끌 수 있어요.")
        self._set(SkillStatus.DISABLED)

    def enable(self) -> None:
        if self.status is not SkillStatus.DISABLED:
            raise Conflict("꺼 둔 스킬만 다시 켤 수 있어요.")
        self._set(SkillStatus.ACTIVE)

    def offer_update(self, version: SkillVersion) -> bool:
        """Keep `version` for review. False if it is what we already have (nothing to review)."""
        if version.content_hash == self.content_hash:
            self.pending = None
            return False
        self.pending = version
        self.updated_at = utcnow()
        return True

    def accept_update(self) -> str:
        """The reviewed version becomes the one employees use. Returns the hash of the old one (to delete)."""
        if self.pending is None:
            raise Conflict("받아 둔 새 버전이 없어요.")
        old, v = self.content_hash, self.pending
        self.content_hash, self.source = v.content_hash, SkillSource(self.source.kind, self.source.location, v.ref)
        self.name, self.description, self.has_scripts = v.name, v.description, v.has_scripts
        self.stripped_keys = list(v.stripped_keys)
        self.pending = None
        self.updated_at = utcnow()
        return old

    def discard_update(self) -> str:
        if self.pending is None:
            raise Conflict("받아 둔 새 버전이 없어요.")
        dropped = self.pending.content_hash
        self.pending = None
        self.updated_at = utcnow()
        return dropped

    def _set(self, status: SkillStatus) -> None:
        self.status = status
        self.updated_at = utcnow()
