from __future__ import annotations

from dataclasses import asdict
from typing import Any, Optional

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..application.roles import CreateRole, DeleteRole, ListRoles, RoleDraft, RolePatch, UpdateRole
from ..application.use_cases import (
    AppointLead,
    FireEmployee,
    HireEmployee,
    ListEmployees,
    Profile,
    ProfilePatch,
    UpdateEmployee,
)


class EmployeeIn(BaseModel):
    name: str
    role: str
    persona: str = ""
    model: str = "sonnet"
    permission_mode: str = "acceptEdits"
    skin: str = "#FFD9B8"
    hair: str = "#5B3A29"
    hair_style: int = 0
    shirt: str = "#7CC6FE"
    routine: str = ""
    skills: list[int] = Field(default=[], max_length=50)
    role_emoji: str = ""


class LeadIn(BaseModel):
    lead: bool = True


class EmployeePatch(BaseModel):
    name: Optional[str] = None
    role: Optional[str] = None
    persona: Optional[str] = None
    model: Optional[str] = None
    permission_mode: Optional[str] = None
    skin: Optional[str] = None
    hair: Optional[str] = None
    hair_style: Optional[int] = None
    shirt: Optional[str] = None
    desk: Optional[int] = None
    routine: Optional[str] = None
    allowed_tools: Optional[list[str]] = None  # replace the "항상 허용" list (the UI only removes from it)
    skills: Optional[list[int]] = Field(default=None, max_length=50)  # replace the attached 🧰 skills
    role_emoji: Optional[str] = None


class RoleIn(BaseModel):
    name: str
    emoji: str = ""
    persona: str = ""
    routine: str = ""
    skills: list[int] = Field(default=[], max_length=50)


class RolePatchIn(BaseModel):
    name: Optional[str] = None
    emoji: Optional[str] = None
    persona: Optional[str] = None
    routine: Optional[str] = None
    skills: Optional[list[int]] = Field(default=None, max_length=50)


def build_router(
    hire: HireEmployee,
    update: UpdateEmployee,
    fire: FireEmployee,
    list_employees: ListEmployees,
    appoint_lead: AppointLead,
) -> APIRouter:
    r = APIRouter(prefix="/api", tags=["staff"])

    @r.get("/offices/{office_id}/employees")
    def list_(office_id: int) -> list[dict[str, Any]]:
        return [asdict(v) for v in list_employees(office_id)]

    @r.post("/offices/{office_id}/employees", status_code=201)
    async def create(office_id: int, body: EmployeeIn) -> dict[str, Any]:
        data = body.model_dump()
        data["skills"] = tuple(data["skills"])
        return asdict(await hire(office_id, Profile(**data)))

    @r.patch("/employees/{employee_id}")
    async def patch(employee_id: int, body: EmployeePatch) -> dict[str, Any]:
        return asdict(await update(employee_id, ProfilePatch(**body.model_dump(exclude_unset=True))))

    @r.post("/employees/{employee_id}/lead")
    async def lead(employee_id: int, body: LeadIn) -> dict[str, Any]:
        """👑 팀장 지정(사무실당 한 명) 또는 해제."""
        return asdict(await appoint_lead(employee_id, body.lead))

    @r.delete("/employees/{employee_id}", status_code=204)
    async def delete(employee_id: int) -> None:
        await fire(employee_id)

    return r


def build_roles_router(list_roles: ListRoles, create: CreateRole, update: UpdateRole, delete: DeleteRole) -> APIRouter:
    """📇 직무 카드: built-in roles plus the owner's own."""
    r = APIRouter(prefix="/api/roles", tags=["staff"])

    @r.get("")
    def list_() -> list[dict[str, Any]]:
        return [asdict(v) for v in list_roles()]

    @r.post("", status_code=201)
    async def create_(body: RoleIn) -> dict[str, Any]:
        data = body.model_dump()
        data["skills"] = tuple(data["skills"])
        return asdict(await create(RoleDraft(**data)))

    @r.patch("/{role_id}")
    async def patch(role_id: int, body: RolePatchIn) -> dict[str, Any]:
        return asdict(await update(role_id, RolePatch(**body.model_dump(exclude_unset=True))))

    @r.delete("/{role_id}", status_code=204)
    async def delete_(role_id: int) -> None:
        await delete(role_id)

    return r
