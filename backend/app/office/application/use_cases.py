from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Optional

from ...shared.domain import NotFound
from ...shared.events import EventBus
from ..domain.events import OfficeClosed
from ..domain.folders import FolderBrowser, FolderListing
from ..domain.office import Office, WorkDir
from ..domain.ports import OfficeRepository, StaffDirectory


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

    def __call__(self, name: str, workdir: str, theme: str) -> Office:
        return self.repo.add(Office.open(name, WorkDir.of(workdir), theme))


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
        self, office_id: int, name: Optional[str] = None, workdir: Optional[str] = None, theme: Optional[str] = None
    ) -> Office:
        office = _load(self.repo, office_id)
        if name is not None:
            office.rename(name)
        if workdir is not None:
            office.move_to(WorkDir.of(workdir))
        if theme is not None:
            office.repaint(theme)
        self.repo.save(office)
        return office


class CloseOffice:
    """Closing removes the office; the staff context reacts to OfficeClosed and lets everyone go."""

    def __init__(self, repo: OfficeRepository, staff: StaffDirectory, bus: EventBus) -> None:
        self.repo, self.staff, self.bus = repo, staff, bus

    async def __call__(self, office_id: int) -> None:
        office = _load(self.repo, office_id)
        office.ensure_closable(self.staff.working_count(office_id))
        await self.bus.publish(OfficeClosed(office_id=office_id))
        self.repo.delete(office_id)


class BrowseFolders:
    """Lets the owner pick a work folder by clicking through their folders."""

    def __init__(self, browser: FolderBrowser) -> None:
        self.browser = browser

    def __call__(self, path: Optional[str] = None, show_hidden: bool = False) -> FolderListing:
        return self.browser.list(path, show_hidden)
