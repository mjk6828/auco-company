"""🎁 꾸러미: list the kits, and make one into an office (folder, employees, recipes) in one go."""

from __future__ import annotations

import asyncio
import logging
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from ...shared.domain import Conflict, Invalid, NotFound
from ..domain import kit_draft
from ..domain.kit import Kit, pick_folder, read_kit
from ..domain.ports import Ask, KitCatalog, Offices, Recipes, Staff

log = logging.getLogger(__name__)

DRAFT_TIMEOUT_S = 180.0  # ✨ 말로 만들기 writes a whole team: longer than a role or workflow draft


def _free(path: Path) -> bool:
    """A folder we may use for a new office: not there yet, or an empty folder."""
    if not os.path.lexists(path):  # a dangling link counts as taken
        return True
    return path.is_dir() and not path.is_symlink() and not any(path.iterdir())


@dataclass(frozen=True)
class Made:
    office_id: int
    workdir: str
    employee_ids: list[int]
    workflow_ids: list[int]


@dataclass(frozen=True)
class KitPreview:
    kit: Kit
    folder: Optional[str]  # the folder it would make now (None: the owner picks one)
    access_labels: dict[str, str]  # 📋 권한 묶음 key → name shown


class ListKits:
    def __init__(self, catalog: KitCatalog, offices: Offices, staff: Staff, root: Path) -> None:
        self.catalog, self.offices, self.staff, self.root = catalog, offices, staff, root

    def __call__(self) -> list[KitPreview]:
        used, labels = self.offices.folders_in_use(), self.staff.access_labels()
        return [
            KitPreview(k, None if k.own_folder else str(pick_folder(self.root, k.name, used, _free)), labels)
            for k in self.catalog.list()
        ]


class InstallKit:
    """미리 보기에서 고친 이름·아이콘·일 메모·폴더로 사무실을 열고, 직원을 채용하고, 레시피를 저장한다.
    중간에 실패하면 만든 것을 되돌린다(사무실 닫기는 직원·레시피도 함께 정리한다)."""

    def __init__(self, catalog: KitCatalog, offices: Offices, staff: Staff, recipes: Recipes, root: Path) -> None:
        self.catalog, self.offices, self.staff, self.recipes, self.root = catalog, offices, staff, recipes, root
        self._lock = asyncio.Lock()  # two at once could pick the same folder

    async def __call__(  # noqa: PLR0913
        self,
        kit_id: str,
        name: str = "",
        icon: Optional[str] = None,
        brief: Optional[str] = None,
        workdir: Optional[str] = None,
    ) -> Made:
        """Left out (None, or an empty name/icon): the kit's own."""
        kit = self.catalog.get(kit_id)
        if kit is None:
            raise NotFound("꾸러미를 찾을 수 없어요.")
        return await self.make(kit, name, icon, brief, workdir)

    async def from_doc(  # noqa: PLR0913
        self,
        doc: object,
        name: str = "",
        icon: Optional[str] = None,
        brief: Optional[str] = None,
        workdir: Optional[str] = None,
    ) -> Made:
        """A kit the owner saw and changed in the preview (a ✨ draft): read like a kit file, then made the same way."""
        return await self.make(read_kit(doc), name, icon, brief, workdir)

    async def make(  # noqa: PLR0913
        self,
        kit: Kit,
        name: str = "",
        icon: Optional[str] = None,
        brief: Optional[str] = None,
        workdir: Optional[str] = None,
    ) -> Made:
        name = name.strip() or kit.name
        icon = icon or kit.icon
        brief = kit.brief if brief is None else brief
        async with self._lock:
            made_folder: Optional[Path] = None  # only a folder this call created is removed on failure
            if workdir is None or not workdir.strip():
                if kit.own_folder:
                    raise Invalid("이 꾸러미는 일할 프로젝트 폴더를 골라 주세요.")
                folder = pick_folder(self.root, name, self.offices.folders_in_use(), _free)
                if not folder.exists():
                    made_folder = folder
                folder.mkdir(parents=True, exist_ok=True)
                workdir = str(folder)
            try:
                office_id = self.offices.open(name, workdir, kit.theme, icon, brief)
            except BaseException:
                _remove_if_empty(made_folder)
                raise
            try:
                employees = {r.key: await self.staff.hire(office_id, r) for r in kit.roles}
                workflows = [await self.recipes.create(office_id, r, employees) for r in kit.recipes]
            except BaseException:  # cancelled too: nothing half-made stays
                try:
                    await self.offices.close(office_id)
                except Exception:
                    log.exception("could not undo kit office %s", office_id)
                    raise  # the office is still there and points at its folder: keep the folder
                _remove_if_empty(made_folder)
                raise
            return Made(office_id, workdir, list(employees.values()), workflows)


@dataclass(frozen=True)
class KitDraft:
    preview: KitPreview
    schedule: Optional[tuple[list[int], str]]  # only suggested
    advice: str


class DraftKit:
    """✨ 말로 만들기: a kit draft from one or two sentences. Nothing is made: it opens in the 🎁 preview."""

    def __init__(self, ask: Ask, catalog: KitCatalog, offices: Offices, staff: Staff, root: Path) -> None:
        self.ask, self.catalog, self.offices, self.staff, self.root = ask, catalog, offices, staff, root
        self._busy = asyncio.Lock()  # one at a time: each is a claude run the owner waits for

    async def __call__(self, goal: str) -> KitDraft:
        checked = kit_draft.goal_text(goal)
        labels = self.staff.access_labels()
        if self._busy.locked():
            raise Conflict("이미 초안을 만들고 있어요. 끝나면 다시 눌러 주세요.")
        async with self._busy:
            raw = await self.ask(kit_draft.SYSTEM, kit_draft.prompt(checked, self.catalog.list()), kit_draft.SCHEMA)
        d = kit_draft.read(raw, list(labels))
        folder = (
            None if d.kit.own_folder else str(pick_folder(self.root, d.kit.name, self.offices.folders_in_use(), _free))
        )
        return KitDraft(KitPreview(d.kit, folder, labels), d.schedule, d.advice)


def _remove_if_empty(folder: Optional[Path]) -> None:
    if folder is not None and folder.is_dir() and not any(folder.iterdir()):
        folder.rmdir()
