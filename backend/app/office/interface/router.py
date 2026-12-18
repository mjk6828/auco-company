from __future__ import annotations

from dataclasses import asdict, is_dataclass
from typing import Any, Optional

from fastapi import APIRouter
from pydantic import BaseModel

from ...shared.domain import iso
from ..application.use_cases import CloseOffice, GetOffice, ListOffices, OpenOffice, OfficeSummary, UpdateOffice
from ..domain.office import Office


class OfficeIn(BaseModel):
    name: str
    workdir: str
    theme: str = "mint"


class OfficePatch(BaseModel):
    name: Optional[str] = None
    workdir: Optional[str] = None
    theme: Optional[str] = None


def office_json(o: Office) -> dict[str, Any]:
    return {"id": o.id, "name": o.name, "workdir": o.workdir.path, "theme": o.theme, "created_at": iso(o.created_at)}


def summary_json(s: OfficeSummary) -> dict[str, Any]:
    members = [asdict(m) if is_dataclass(m) else m for m in s.members]  # type: ignore[arg-type]
    return {**office_json(s.office), "headcount": len(members), "working": s.working, "employees": members}


def build_router(
    open_office: OpenOffice,
    get_office: GetOffice,
    list_offices: ListOffices,
    update_office: UpdateOffice,
    close_office: CloseOffice,
) -> APIRouter:
    r = APIRouter(prefix="/api/offices", tags=["office"])

    @r.get("")
    def list_() -> list[dict[str, Any]]:
        return [summary_json(s) for s in list_offices()]

    @r.post("", status_code=201)
    def create(body: OfficeIn) -> dict[str, Any]:
        return office_json(open_office(body.name, body.workdir, body.theme))

    @r.get("/{office_id}")
    def get(office_id: int) -> dict[str, Any]:
        return office_json(get_office(office_id))

    @r.patch("/{office_id}")
    def patch(office_id: int, body: OfficePatch) -> dict[str, Any]:
        return office_json(update_office(office_id, **body.model_dump(exclude_unset=True)))

    @r.delete("/{office_id}", status_code=204)
    async def delete(office_id: int) -> None:
        await close_office(office_id)

    return r
