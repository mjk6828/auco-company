from __future__ import annotations

import asyncio
import secrets
import time
from dataclasses import dataclass, field
from typing import Optional
from urllib.parse import unquote

from ...shared.domain import Conflict, DomainError, Invalid, NotFound, iso
from ...shared.events import EventBus
from ..domain.bundle import SKILL_FILE, Bundle
from ..domain.events import SkillChanged, SkillRemoved
from ..domain.ports import LocalSkillCatalog, SkillFetcher, SkillRepository, SkillStore
from ..domain.remote import RemoteSource, find_skills, parse_source
from ..domain.skill import Skill, SkillSource, SkillVersion, SourceKind, slugify, unique_slug

DESCRIPTION_SHOWN = 300
SKILL_MD_SHOWN = 200 * 1024
MAX_IMPORT = 100


@dataclass(frozen=True)
class UpdateView:
    """A newer version waiting for review."""

    ref: str
    name: str
    description: str
    has_scripts: bool
    stripped_keys: list[str]
    content_hash: str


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
    update: Optional[UpdateView]
    created_at: Optional[str]
    updated_at: Optional[str]


def _short(text: str) -> str:
    return text if len(text) <= DESCRIPTION_SHOWN else text[:DESCRIPTION_SHOWN] + "…"


def to_view(s: Skill) -> SkillView:
    description = _short(s.description)
    p = s.pending
    update = (
        UpdateView(p.ref, p.name, _short(p.description), p.has_scripts, list(p.stripped_keys), p.content_hash)
        if p
        else None
    )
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
        update=update,
        created_at=iso(s.created_at),
        updated_at=iso(s.updated_at),
    )


@dataclass(frozen=True)
class FileView:
    path: str
    size: int
    executable: bool


@dataclass(frozen=True)
class Changes:
    added: list[str]
    removed: list[str]
    changed: list[str]


@dataclass(frozen=True)
class VersionDetail:
    files: list[FileView]
    skill_md: str  # cleaned SKILL.md as text, for the review card (drawn as text only)
    skill_md_cut: bool


@dataclass(frozen=True)
class SkillDetail:
    skill: SkillView
    files: list[FileView]
    skill_md: str
    skill_md_cut: bool
    update: Optional[VersionDetail]  # the newer version waiting for review, if any
    changes: Optional[Changes]  # how it differs from the current one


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

    def _version(self, skill_id: int, content_hash: str) -> VersionDetail:
        files = [FileView(f.path, f.size, f.executable) for f in self.store.files(skill_id, content_hash)]
        raw = self.store.read(skill_id, content_hash, SKILL_FILE)
        text = raw[:SKILL_MD_SHOWN].decode("utf-8", errors="replace")
        return VersionDetail(files, text, len(raw) > SKILL_MD_SHOWN)

    def __call__(self, skill_id: int) -> SkillDetail:
        skill = _get(self.repo, skill_id)
        now = self._version(skill_id, skill.content_hash)
        update = changes = None
        if skill.pending is not None:
            try:
                update = self._version(skill_id, skill.pending.content_hash)
            except NotFound:  # the waiting version's files are gone: show the skill, offer no update
                return SkillDetail(to_view(skill), now.files, now.skill_md, now.skill_md_cut, None, None)
            old = self.store.file_hashes(skill_id, skill.content_hash)
            new = self.store.file_hashes(skill_id, skill.pending.content_hash)
            changes = Changes(
                added=sorted(set(new) - set(old)),
                removed=sorted(set(old) - set(new)),
                changed=sorted(p for p in set(old) & set(new) if old[p] != new[p]),
            )
        return SkillDetail(to_view(skill), now.files, now.skill_md, now.skill_md_cut, update, changes)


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


# ---------- from the internet ----------

FETCH_TTL_S = 600
FETCH_KEEP = 5
MAX_CANDIDATES = 100


@dataclass(frozen=True)
class Candidate:
    path: str  # skill folder inside the archive ("" = the top)
    name: str
    description: str
    files: int
    has_scripts: bool
    stripped_keys: list[str]
    imported: bool
    error: str  # why it cannot be added ("" = it can)


@dataclass(frozen=True)
class FetchView:
    token: str
    source: str
    ref: str
    candidates: list[Candidate]


@dataclass
class _Fetched:
    source: RemoteSource
    ref: str
    bundles: dict[str, Bundle | str]  # path → checked bundle, or the reason it was refused
    at: float


class FetchedArchives:
    """Downloads waiting for the owner to pick skills: in memory, a few at a time, for ten minutes."""

    def __init__(self, clock=time.monotonic) -> None:  # type: ignore[no-untyped-def]
        self.clock = clock
        self._items: dict[str, _Fetched] = {}

    def put(self, item: _Fetched) -> str:
        self._drop_old()
        while len(self._items) >= FETCH_KEEP:
            self._items.pop(next(iter(self._items)))
        token = secrets.token_urlsafe(16)
        self._items[token] = item
        return token

    def get(self, token: str) -> _Fetched:
        self._drop_old()
        item = self._items.get(token)
        if item is None:
            raise NotFound("받은 지 오래되었어요. 주소로 다시 받아 주세요.")
        return item

    def _drop_old(self) -> None:
        now = self.clock()
        for t in [t for t, i in self._items.items() if now - i.at > FETCH_TTL_S]:
            del self._items[t]


def _folder_name(source: RemoteSource, path: str) -> str:
    return path.rsplit("/", 1)[-1] if path else (source.repo or "skill")


def _checked(files: list, folder: str) -> Bundle | str:  # type: ignore[type-arg]
    try:
        return Bundle.build(files, folder)
    except DomainError as e:
        return e.message


class FetchSkills:
    def __init__(self, repo: SkillRepository, fetcher: SkillFetcher, cache: FetchedArchives) -> None:
        self.repo, self.fetcher, self.cache = repo, fetcher, cache

    async def __call__(self, url: str) -> FetchView:
        source = parse_source(url)
        archive = await self.fetcher.download(source)
        found = find_skills(archive.files, source.subpath)
        if not found:
            raise Invalid("이 주소에서 SKILL.md가 있는 폴더를 찾지 못했어요.")
        if len(found) > MAX_CANDIDATES:
            raise Invalid(
                f"스킬이 너무 많아요 ({MAX_CANDIDATES}개까지). 폴더 주소(/tree/<브랜치>/<폴더>)로 좁혀 주세요."
            )
        bundles: dict[str, Bundle | str] = {}
        candidates = []
        for f in found:
            b = await asyncio.to_thread(_checked, f.files, _folder_name(source, f.path))
            bundles[f.path] = b
            imported = self.repo.find_by_source(source.kind, source.location(f.path)) is not None
            if isinstance(b, Bundle):
                d = b.doc
                candidates.append(
                    Candidate(f.path, d.name, _short(d.description), len(b.files), b.has_scripts,
                              list(d.stripped_keys), imported, "")
                )  # fmt: skip
            else:
                candidates.append(
                    Candidate(f.path, _folder_name(source, f.path), "", len(f.files), False, [], imported, b)
                )
        token = self.cache.put(_Fetched(source, archive.ref, bundles, self.cache.clock()))
        return FetchView(token, source.location(""), archive.ref, candidates)


class AddFetchedSkills:
    def __init__(self, repo: SkillRepository, cache: FetchedArchives, add: AddBundle) -> None:
        self.repo, self.cache, self.add = repo, cache, add

    async def __call__(self, token: str, paths: list[str]) -> ImportResult:
        if not paths:
            raise Invalid("보관함에 넣을 스킬을 골라 주세요.")
        if len(paths) > MAX_CANDIDATES:
            raise Invalid(f"한 번에 {MAX_CANDIDATES}개까지 넣을 수 있어요.")
        item = self.cache.get(token)
        result = ImportResult()
        for path in dict.fromkeys(paths):
            b = item.bundles.get(path)
            location = item.source.location(path)
            if b is None:
                result.skipped.append(Skipped(path, "받은 묶음에 없는 폴더예요."))
            elif isinstance(b, str):
                result.skipped.append(Skipped(path, b))
            elif self.repo.find_by_source(item.source.kind, location) is not None:
                result.skipped.append(Skipped(path, "이미 보관함에 있어요."))
            else:
                try:
                    skill = await self.add(b, SkillSource(item.source.kind, location, item.ref))
                    result.added.append(to_view(skill))
                except DomainError as e:
                    result.skipped.append(Skipped(path, e.message))
        return result


@dataclass(frozen=True)
class UpdateCheck:
    found: bool  # a different version is waiting for review
    skill: SkillView


class SkillLocks:
    """One lock per skill for the steps that change its stored versions (check, accept, discard, remove).

    A check waits on the internet; without this, two of them, or a check and an accept, would each act on
    what they read before the wait and leave the skill pointing at removed files.
    """

    def __init__(self) -> None:
        self._locks: dict[int, asyncio.Lock] = {}

    def __call__(self, skill_id: int) -> asyncio.Lock:
        return self._locks.setdefault(skill_id, asyncio.Lock())


class CheckSkillUpdate:
    """Looks at the skill's source again. A different version is stored beside the current one, for review."""

    def __init__(
        self,
        repo: SkillRepository,
        store: SkillStore,
        fetcher: SkillFetcher,
        catalog: LocalSkillCatalog,
        bus: EventBus,
        locks: SkillLocks,
    ) -> None:
        self.repo, self.store, self.fetcher, self.catalog, self.bus = repo, store, fetcher, catalog, bus
        self.locks = locks

    async def _latest(self, skill: Skill) -> tuple[Bundle, str]:
        if skill.source.kind is SourceKind.LOCAL:
            files = await asyncio.to_thread(self.catalog.load_location, skill.source.location)
            folder = skill.source.location.rstrip("/").rsplit("/", 1)[-1]
            return await asyncio.to_thread(Bundle.build, files, folder), ""
        source = parse_source(skill.source.location.split("#", 1)[0])
        path = source.subpath if source.kind is SourceKind.GITHUB else unquote(skill.source.location.partition("#")[2])
        archive = await self.fetcher.download(source)
        match = next((f for f in find_skills(archive.files, path) if f.path == path), None)
        if match is None:
            raise Invalid("원래 주소에서 이 스킬 폴더를 더 이상 찾을 수 없어요.")
        return await asyncio.to_thread(Bundle.build, match.files, _folder_name(source, path)), archive.ref

    async def __call__(self, skill_id: int) -> UpdateCheck:
        async with self.locks(skill_id):
            seen = _get(self.repo, skill_id)
            bundle, ref = await self._latest(seen)
            bundle = bundle.named(seen.slug)
            # read again after the wait: the owner may have turned it off meanwhile, which must stay
            skill = self.repo.get(skill_id)
            if skill is None:
                raise NotFound("스킬을 찾을 수 없어요.")
            new_hash = bundle.content_hash
            if new_hash != skill.content_hash and (skill.pending is None or skill.pending.content_hash != new_hash):
                try:
                    await asyncio.to_thread(self.store.put, skill_id, bundle)
                except OSError as e:
                    raise Invalid("새 버전 파일을 저장할 수 없어요. 데이터 폴더 권한을 확인해 주세요.") from e
                skill = self.repo.get(skill_id)  # nothing else changes versions while we hold the lock
                if skill is None:
                    self.store.remove(skill_id)
                    raise NotFound("스킬을 찾을 수 없어요.")
            previous = skill.pending
            found = skill.offer_update(SkillVersion.of(bundle, ref or skill.source.ref))
            self.repo.save(skill)
            if previous is not None and previous.content_hash not in (skill.content_hash, new_hash):
                self.store.remove_version(skill_id, previous.content_hash)  # an older waiting version is replaced
        await self.bus.publish(SkillChanged(skill=skill))
        return UpdateCheck(found, to_view(skill))


class AcceptSkillUpdate:
    def __init__(self, repo: SkillRepository, store: SkillStore, bus: EventBus, locks: SkillLocks) -> None:
        self.repo, self.store, self.bus, self.locks = repo, store, bus, locks

    async def __call__(self, skill_id: int, reviewed: Optional[str] = None) -> SkillView:
        async with self.locks(skill_id):
            skill = _get(self.repo, skill_id)
            if reviewed is not None and (skill.pending is None or skill.pending.content_hash != reviewed):
                raise Conflict(CHANGED_WHILE_REVIEWING)  # a newer check replaced what the owner read
            if skill.pending is not None and not self.store.verify(skill_id, skill.pending.content_hash):
                raise Invalid("받아 둔 새 버전 파일이 바뀌었어요. 버리고 다시 확인해 주세요.")
            old = skill.accept_update()
            self.repo.save(skill)
            self.store.remove_version(skill_id, old)
        await self.bus.publish(SkillChanged(skill=skill))
        return to_view(skill)


class DiscardSkillUpdate:
    def __init__(self, repo: SkillRepository, store: SkillStore, bus: EventBus, locks: SkillLocks) -> None:
        self.repo, self.store, self.bus, self.locks = repo, store, bus, locks

    async def __call__(self, skill_id: int) -> SkillView:
        async with self.locks(skill_id):
            skill = _get(self.repo, skill_id)
            dropped = skill.discard_update()
            self.repo.save(skill)
            self.store.remove_version(skill_id, dropped)
        await self.bus.publish(SkillChanged(skill=skill))
        return to_view(skill)


# ---------- for other contexts ----------


class UsableSkills:
    """Which of these skills may be attached to an employee (reviewed and in use)."""

    def __init__(self, repo: SkillRepository) -> None:
        self.repo = repo

    def __call__(self, skill_ids: list[int]) -> set[int]:
        wanted = set(skill_ids)
        return {s.id for s in self.repo.list_all() if s.id in wanted and s.usable}  # type: ignore[misc]

    def listing(self) -> list[tuple[int, str, str, str]]:
        """Every usable skill as (id, slug, name, description), in the library's order."""
        return [(s.id, s.slug, s.name, s.description) for s in self.repo.list_all() if s.usable]  # type: ignore[misc]


@dataclass(frozen=True)
class MountFile:
    path: str  # relative, checked when the skill came in
    data: bytes
    executable: bool


@dataclass(frozen=True)
class Mount:
    slug: str
    files: list[MountFile]  # exactly the bytes that matched the reviewed hash (read once: no swap after the check)


@dataclass(frozen=True)
class PreparedSkills:
    mounts: list[Mount]
    notes: list[str]  # for the task diary: skills left out and why


class PrepareSkills:
    """The reviewed files of an employee's skills, right before a run. Anything changed on disk is left out.

    The bytes are read and hashed in one pass and handed over as they are, so what claude gets is what matched.
    """

    def __init__(self, repo: SkillRepository, store: SkillStore) -> None:
        self.repo, self.store = repo, store

    def __call__(self, skill_ids: list[int]) -> PreparedSkills:
        mounts: list[Mount] = []
        notes: list[str] = []
        for sid in dict.fromkeys(skill_ids):
            skill = self.repo.get(sid)
            if skill is None:
                continue  # removed: the employee is being detached from it
            if not skill.usable:
                notes.append(f"💤 꺼 둔 스킬은 빼고 일해요: {skill.slug}")
            elif (files := self.store.load(sid, skill.content_hash)) is None:
                notes.append(f"⚠️ 보관함의 스킬 파일이 바뀌어 빼고 일해요: {skill.slug}")
            else:
                mounts.append(Mount(skill.slug, [MountFile(f.path, f.data, f.executable) for f in files]))
        return PreparedSkills(mounts, notes)


# ---------- review states ----------


CHANGED_WHILE_REVIEWING = "검토하는 동안 스킬이 바뀌었어요. 다시 읽어 보고 눌러 주세요."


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

    async def __call__(self, skill_id: int, reviewed: Optional[str] = None) -> SkillView:  # type: ignore[override]
        """`reviewed`: the content hash the owner read. Approving something else is refused."""
        skill = _get(self.repo, skill_id)
        if reviewed is not None and reviewed != skill.content_hash:
            raise Conflict(CHANGED_WHILE_REVIEWING)
        return await super().__call__(skill_id)


class DisableSkill(_Transition):
    def _apply(self, skill: Skill) -> None:
        skill.disable()


class EnableSkill(_Transition):
    def _apply(self, skill: Skill) -> None:
        skill.enable()


class RemoveSkill:
    def __init__(self, repo: SkillRepository, store: SkillStore, bus: EventBus, locks: SkillLocks) -> None:
        self.repo, self.store, self.bus, self.locks = repo, store, bus, locks

    async def __call__(self, skill_id: int) -> None:
        async with self.locks(skill_id):  # waits for a running update check, so it cannot add files after
            _get(self.repo, skill_id)
            self.store.remove(skill_id)  # files first: if that fails the skill stays listed, not half gone
            self.repo.delete(skill_id)
        await self.bus.publish(SkillRemoved(skill_id=skill_id))
