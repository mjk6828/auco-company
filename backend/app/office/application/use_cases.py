from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Optional

from ...shared.domain import Conflict, NotFound
from ...shared.events import EventBus
from ..domain.division import MAX_DIVISIONS, Division
from ..domain.events import DivisionRemoved, OfficeClosed
from ..domain.folders import FolderBrowser, FolderListing
from ..domain.office import DEFAULT_ICON, Office, WorkDir
from ..domain.ports import DivisionRepository, OfficeRepository, StaffDirectory


@dataclass(frozen=True)
class OfficeSummary:
    office: Office
    members: list[Any]  # staff views, as the staff context publishes them
    working: int


def _load(repo: OfficeRepository, office_id: int) -> Office:
    office = repo.get(office_id)
    if office is None:
        raise NotFound("사무실을 찾을 수 없어요.")
    return office


class OpenOffice:
    def __init__(self, repo: OfficeRepository) -> None:
        self.repo = repo

    def __call__(self, name: str, workdir: str, theme: str, icon: str = DEFAULT_ICON, brief: str = "") -> Office:
        return self.repo.add(Office.open(name, WorkDir.of(workdir), theme, icon, brief))


class GetOffice:
    def __init__(self, repo: OfficeRepository) -> None:
        self.repo = repo

    def __call__(self, office_id: int) -> Office:
        return _load(self.repo, office_id)

    def find(self, office_id: int) -> Optional[Office]:
        return self.repo.get(office_id)


class ListOffices:
    def __init__(self, repo: OfficeRepository, staff: StaffDirectory) -> None:
        self.repo, self.staff = repo, staff

    def __call__(self) -> list[OfficeSummary]:
        return [
            OfficeSummary(o, self.staff.members(o.id), self.staff.working_count(o.id))  # type: ignore[arg-type]
            for o in self.repo.list()
        ]


class UpdateOffice:
    def __init__(self, repo: OfficeRepository) -> None:
        self.repo = repo

    def __call__(
        self,
        office_id: int,
        name: Optional[str] = None,
        workdir: Optional[str] = None,
        theme: Optional[str] = None,
        blurb: Optional[str] = None,
        icon: Optional[str] = None,
        brief: Optional[str] = None,
    ) -> Office:
        office = _load(self.repo, office_id)
        if name is not None:
            office.rename(name)
        if workdir is not None:
            office.move_to(WorkDir.of(workdir))
        if theme is not None:
            office.repaint(theme)
        if blurb is not None:
            office.describe(blurb)
        if icon is not None:
            office.set_icon(icon)
        if brief is not None:
            office.write_brief(brief)
        self.repo.save(office)
        return office


class CloseOffice:
    """Closing removes the office; the staff context reacts to OfficeClosed and lets everyone go."""

    def __init__(
        self, repo: OfficeRepository, staff: StaffDirectory, bus: EventBus, divisions: DivisionRepository
    ) -> None:
        self.repo, self.staff, self.bus, self.divisions = repo, staff, bus, divisions

    async def __call__(self, office_id: int) -> None:
        office = _load(self.repo, office_id)
        office.ensure_closable(self.staff.working_count(office_id))
        await self.bus.publish(OfficeClosed(office_id=office_id))
        self.repo.delete(office_id)
        _left(self.divisions, office.division_id, office_id)


class BrowseFolders:
    """Lets the owner pick a work folder by clicking through their folders."""

    def __init__(self, browser: FolderBrowser) -> None:
        self.browser = browser

    def __call__(self, path: Optional[str] = None, show_hidden: bool = False) -> FolderListing:
        return self.browser.list(path, show_hidden)


# ---------- 🏢 divisions ----------


@dataclass(frozen=True)
class DivisionView:
    division: Division
    office_ids: list[int]


def _load_division(repo: DivisionRepository, division_id: int) -> Division:
    division = repo.get(division_id)
    if division is None:
        raise NotFound("본부를 찾을 수 없어요.")
    return division


def _members(offices: OfficeRepository, division_id: int) -> list[int]:
    return [o.id for o in offices.list() if o.division_id == division_id and o.id is not None]


def _left(divisions: DivisionRepository, division_id: Optional[int], office_id: int) -> None:
    """An office left a division: if its lead headed it, the division has no head now."""
    if division_id is None:
        return
    division = divisions.get(division_id)
    if division is not None and division.head_office_id == office_id:
        division.office_left(office_id)
        divisions.save(division)


class ListDivisions:
    def __init__(self, divisions: DivisionRepository, offices: OfficeRepository) -> None:
        self.divisions, self.offices = divisions, offices

    def __call__(self) -> list[DivisionView]:
        all_offices = self.offices.list()
        return [
            DivisionView(d, [o.id for o in all_offices if o.division_id == d.id and o.id is not None])
            for d in self.divisions.list()
        ]


class CreateDivision:
    def __init__(self, divisions: DivisionRepository) -> None:
        self.divisions = divisions

    def __call__(self, name: str, emoji: str = "🏢") -> DivisionView:
        if len(self.divisions.list()) >= MAX_DIVISIONS:
            raise Conflict(f"본부는 {MAX_DIVISIONS}개까지 만들 수 있어요.")
        return DivisionView(self.divisions.add(Division.create(name, emoji)), [])


_KEEP = object()


class UpdateDivision:
    def __init__(self, divisions: DivisionRepository, offices: OfficeRepository) -> None:
        self.divisions, self.offices = divisions, offices

    def __call__(
        self,
        division_id: int,
        name: Optional[str] = None,
        emoji: Optional[str] = None,
        head_office_id: object = _KEEP,  # an office id, None (nobody), or left out (unchanged)
    ) -> DivisionView:
        division = _load_division(self.divisions, division_id)
        members = _members(self.offices, division_id)
        if name is not None:
            division.rename(name)
        if emoji is not None:
            division.change_emoji(emoji)
        if head_office_id is not _KEEP:
            division.choose_head(head_office_id if isinstance(head_office_id, int) else None, set(members))
        self.divisions.save(division)
        return DivisionView(division, members)


class DeleteDivision:
    """The division goes; its offices stay, ungrouped (nothing of theirs is touched). Its division issues go
    with it (main.py: DivisionRemoved)."""

    def __init__(self, divisions: DivisionRepository, bus: EventBus) -> None:
        self.divisions, self.bus = divisions, bus

    async def __call__(self, division_id: int) -> None:
        _load_division(self.divisions, division_id)
        self.divisions.delete(division_id)
        await self.bus.publish(DivisionRemoved(division_id=division_id))


class GetDivision:
    """One division with its offices (for the work context's division issues)."""

    def __init__(self, divisions: DivisionRepository, offices: OfficeRepository) -> None:
        self.divisions, self.offices = divisions, offices

    def find(self, division_id: int) -> Optional[DivisionView]:
        division = self.divisions.get(division_id)
        if division is None:
            return None
        return DivisionView(division, _members(self.offices, division_id))


class MoveOffice:
    """Put an office in a division, or take it out (None)."""

    def __init__(self, offices: OfficeRepository, divisions: DivisionRepository) -> None:
        self.offices, self.divisions = offices, divisions

    def __call__(self, office_id: int, division_id: Optional[int]) -> Office:
        office = _load(self.offices, office_id)
        if division_id is not None:
            _load_division(self.divisions, division_id)
        left = office.join(division_id)
        self.offices.save(office)
        if left is not None:
            _left(self.divisions, left, office_id)
        return office
