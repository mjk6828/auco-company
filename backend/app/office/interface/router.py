from __future__ import annotations

from dataclasses import asdict, is_dataclass
from typing import Any, Optional

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ...shared.domain import iso
from ..application.use_cases import (
    BrowseFolders,
    CloseOffice,
    CreateDivision,
    DeleteDivision,
    DivisionView,
    GetOffice,
    ListDivisions,
    ListOffices,
    MoveOffice,
    OfficeSummary,
    OpenOffice,
    UpdateDivision,
    UpdateOffice,
)
from ..domain.office import Office


class OfficeIn(BaseModel):
    name: str
    workdir: str
    theme: str = "mint"
    icon: str = Field(default="🏠", max_length=50)
    brief: str = Field(default="", max_length=5000)


class OfficePatch(BaseModel):
    name: Optional[str] = None
    workdir: Optional[str] = None
    theme: Optional[str] = None
    blurb: Optional[str] = Field(default=None, max_length=1000)
    icon: Optional[str] = Field(default=None, max_length=50)
    brief: Optional[str] = Field(default=None, max_length=5000)


class DivisionIn(BaseModel):
    name: str = Field(max_length=200)
    emoji: str = Field(default="🏢", max_length=50)


class DivisionPatch(BaseModel):
    name: Optional[str] = Field(default=None, max_length=200)
    emoji: Optional[str] = Field(default=None, max_length=50)
    head_office_id: Optional[int] = None  # sent as null: nobody heads it; left out: unchanged


class MoveIn(BaseModel):
    division_id: Optional[int] = None  # null: out of any division


def office_json(o: Office) -> dict[str, Any]:
    return {
        "id": o.id,
        "name": o.name,
        "workdir": o.workdir.path,
        "theme": o.theme,
        "created_at": iso(o.created_at),
        "division_id": o.division_id,
        "blurb": o.blurb,
        "icon": o.icon,
        "brief": o.brief,
    }


def division_json(v: DivisionView) -> dict[str, Any]:
    d = v.division
    return {
        "id": d.id,
        "name": d.name,
        "emoji": d.emoji,
        "head_office_id": d.head_office_id,
        "office_ids": v.office_ids,
        "created_at": iso(d.created_at),
    }


def summary_json(s: OfficeSummary) -> dict[str, Any]:
    members = [asdict(m) if is_dataclass(m) else m for m in s.members]  # type: ignore[arg-type]
    return {**office_json(s.office), "headcount": len(members), "working": s.working, "employees": members}


def build_router(
    open_office: OpenOffice,
    get_office: GetOffice,
    list_offices: ListOffices,
    update_office: UpdateOffice,
    close_office: CloseOffice,
    browse_folders: BrowseFolders,
    list_divisions: ListDivisions,
    create_division: CreateDivision,
    update_division: UpdateDivision,
    delete_division: DeleteDivision,
    move_office: MoveOffice,
) -> APIRouter:
    r = APIRouter(prefix="/api", tags=["office"])

    @r.get("/folders")
    def folders(path: Optional[str] = None, hidden: bool = False) -> dict[str, Any]:
        """Sub-folder names of `path` (default: home) for the work-folder picker. Never lists files."""
        return asdict(browse_folders(path, hidden))

    @r.get("/offices")
    def list_() -> list[dict[str, Any]]:
        return [summary_json(s) for s in list_offices()]

    @r.post("/offices", status_code=201)
    def create(body: OfficeIn) -> dict[str, Any]:
        return office_json(open_office(body.name, body.workdir, body.theme, body.icon, body.brief))

    @r.get("/offices/{office_id}")
    def get(office_id: int) -> dict[str, Any]:
        return office_json(get_office(office_id))

    @r.patch("/offices/{office_id}")
    def patch(office_id: int, body: OfficePatch) -> dict[str, Any]:
        return office_json(update_office(office_id, **body.model_dump(exclude_unset=True)))

    @r.delete("/offices/{office_id}", status_code=204)
    async def delete(office_id: int) -> None:
        await close_office(office_id)

    @r.put("/offices/{office_id}/division")
    def move(office_id: int, body: MoveIn) -> dict[str, Any]:
        """🏢 put the office in a division, or take it out (division_id: null)."""
        return office_json(move_office(office_id, body.division_id))

    @r.get("/divisions")
    def divisions() -> list[dict[str, Any]]:
        return [division_json(v) for v in list_divisions()]

    @r.post("/divisions", status_code=201)
    def create_division_(body: DivisionIn) -> dict[str, Any]:
        return division_json(create_division(body.name, body.emoji))

    @r.patch("/divisions/{division_id}")
    def patch_division(division_id: int, body: DivisionPatch) -> dict[str, Any]:
        changes = body.model_dump(exclude_unset=True)
        return division_json(update_division(division_id, **changes))

    @r.delete("/divisions/{division_id}", status_code=204)
    async def delete_division_(division_id: int) -> None:
        await delete_division(division_id)

    return r
