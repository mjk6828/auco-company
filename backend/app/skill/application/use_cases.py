from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import Optional

from ...shared.domain import DomainError, Invalid, NotFound, iso
from ...shared.events import EventBus
from ..domain.bundle import SKILL_FILE, Bundle
from ..domain.events import SkillChanged, SkillRemoved
from ..domain.ports import LocalSkillCatalog, SkillRepository, SkillStore
from ..domain.skill import Skill, SkillSource, SourceKind, slugify, unique_slug

DESCRIPTION_SHOWN = 300
SKILL_MD_SHOWN = 200 * 1024
MAX_IMPORT = 100


@dataclass(frozen=True)
class SkillView:
    id: int
    slug: str
    name: str
    description: str
    source_kind: str
    source_location: str
    source_ref: str
    status: str
    has_scripts: bool
    stripped_keys: list[str]
    content_hash: str
    created_at: Optional[str]
    updated_at: Optional[str]


def to_view(s: Skill) -> SkillView:
    description = s.description if len(s.description) <= DESCRIPTION_SHOWN else s.description[:DESCRIPTION_SHOWN] + "…"
    return SkillView(
        id=s.id or 0,
        slug=s.slug,
        name=s.name,
        description=description,
        source_kind=s.source.kind.value,
        source_location=s.source.location,
        source_ref=s.source.ref,
        status=s.status.value,
        has_scripts=s.has_scripts,
        stripped_keys=list(s.stripped_keys),
        content_hash=s.content_hash,
        created_at=iso(s.created_at),
        updated_at=iso(s.updated_at),
    )


@dataclass(frozen=True)
class FileView:
    path: str
    size: int
    executable: bool


@dataclass(frozen=True)
class SkillDetail:
    skill: SkillView
    files: list[FileView]
    skill_md: str  # cleaned SKILL.md as text, for the review card (drawn as text only)
    skill_md_cut: bool


@dataclass(frozen=True)
class LocalSkillView:
    key: str
    name: str
    description: str
    origin: str
    imported: bool


@dataclass(frozen=True)
class Skipped:
    key: str
    reason: str


@dataclass(frozen=True)
class ImportResult:
    added: list[SkillView] = field(default_factory=list)
    skipped: list[Skipped] = field(default_factory=list)


def _get(repo: SkillRepository, skill_id: int) -> Skill:
    skill = repo.get(skill_id)
    if skill is None:
        raise NotFound("스킬을 찾을 수 없어요.")
    return skill


class ListSkills:
    def __init__(self, repo: SkillRepository) -> None:
        self.repo = repo

    def __call__(self) -> list[SkillView]:
        return [to_view(s) for s in self.repo.list_all()]


class GetSkill:
    def __init__(self, repo: SkillRepository, store: SkillStore) -> None:
        self.repo, self.store = repo, store

    def __call__(self, skill_id: int) -> SkillDetail:
        skill = _get(self.repo, skill_id)
        files = [FileView(f.path, f.size, f.executable) for f in self.store.files(skill_id, skill.content_hash)]
        raw = self.store.read(skill_id, skill.content_hash, SKILL_FILE)
        cut = len(raw) > SKILL_MD_SHOWN
        text = raw[:SKILL_MD_SHOWN].decode("utf-8", errors="replace")
        return SkillDetail(to_view(skill), files, text, cut)


class ListLocalSkills:
    def __init__(self, repo: SkillRepository, catalog: LocalSkillCatalog) -> None:
        self.repo, self.catalog = repo, catalog

    def __call__(self) -> list[LocalSkillView]:
        out = []
        for c in self.catalog.list():
            imported = self.repo.find_by_source(SourceKind.LOCAL, c.location) is not None
            out.append(LocalSkillView(c.key, c.name, c.description[:DESCRIPTION_SHOWN], c.origin, imported))
        return out


class AddBundle:
    """Puts a checked bundle into the library as a skill waiting for review (shared by every way in)."""

    def __init__(self, repo: SkillRepository, store: SkillStore, bus: EventBus) -> None:
        self.repo, self.store, self.bus = repo, store, bus

    async def __call__(self, bundle: Bundle, source: SkillSource) -> Skill:
        slug = unique_slug(slugify(bundle.doc.name), self.repo.slugs())
        bundle = bundle.named(slug)  # claude knows it as auco-skills:<slug>
        skill = self.repo.add(Skill.bring_in(bundle, slug, source))
        assert skill.id is not None
        try:
            await asyncio.to_thread(self._write, skill.id, bundle)
        except BaseException as e:
            self.repo.delete(skill.id)  # no row without its files
            try:
                self.store.remove(skill.id)
            except DomainError:
                pass
            if isinstance(e, OSError):
                raise Invalid("스킬 파일을 저장할 수 없어요. 데이터 폴더 권한을 확인해 주세요.") from e
            raise
        await self.bus.publish(SkillChanged(skill=skill))
        return skill

    def _write(self, skill_id: int, bundle: Bundle) -> None:
        self.store.remove(skill_id)  # a fresh id never inherits files left behind under the same number
        self.store.put(skill_id, bundle)


class ImportLocalSkills:
    def __init__(self, repo: SkillRepository, catalog: LocalSkillCatalog, add: AddBundle) -> None:
        self.repo, self.catalog, self.add = repo, catalog, add

    async def __call__(self, keys: list[str]) -> ImportResult:
        if not keys:
            raise Invalid("가져올 스킬을 골라 주세요.")
        if len(keys) > MAX_IMPORT:
            raise Invalid(f"한 번에 {MAX_IMPORT}개까지 가져올 수 있어요.")
        result = ImportResult()
        for key in dict.fromkeys(keys):  # same key twice: once
            try:
                local, files = await asyncio.to_thread(self.catalog.load, key)  # file reads off the event loop
                if self.repo.find_by_source(SourceKind.LOCAL, local.location) is not None:
                    result.skipped.append(Skipped(key, "이미 보관함에 있어요."))
                    continue
                folder = local.location.rstrip("/").rsplit("/", 1)[-1]
                bundle = await asyncio.to_thread(Bundle.build, files, folder)
                skill = await self.add(bundle, SkillSource(SourceKind.LOCAL, local.location))
                result.added.append(to_view(skill))
            except DomainError as e:
                result.skipped.append(Skipped(key, e.message))
        return result


class _Transition:
    def __init__(self, repo: SkillRepository, bus: EventBus) -> None:
        self.repo, self.bus = repo, bus

    def _apply(self, skill: Skill) -> None:
        raise NotImplementedError

    async def __call__(self, skill_id: int) -> SkillView:
        skill = _get(self.repo, skill_id)
        self._apply(skill)
        self.repo.save(skill)
        await self.bus.publish(SkillChanged(skill=skill))
        return to_view(skill)


class ApproveSkill(_Transition):
    def _apply(self, skill: Skill) -> None:
        skill.approve()


class DisableSkill(_Transition):
    def _apply(self, skill: Skill) -> None:
        skill.disable()


class EnableSkill(_Transition):
    def _apply(self, skill: Skill) -> None:
        skill.enable()


class RemoveSkill:
    def __init__(self, repo: SkillRepository, store: SkillStore, bus: EventBus) -> None:
        self.repo, self.store, self.bus = repo, store, bus

    async def __call__(self, skill_id: int) -> None:
        _get(self.repo, skill_id)
        self.store.remove(skill_id)  # files first: if that fails the skill stays listed, not half gone
        self.repo.delete(skill_id)
        await self.bus.publish(SkillRemoved(skill_id=skill_id))
