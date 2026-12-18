from __future__ import annotations

from dataclasses import asdict
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel

from ..application.use_cases import (
    ApproveSkill,
    DisableSkill,
    EnableSkill,
    GetSkill,
    ImportLocalSkills,
    ListLocalSkills,
    ListSkills,
    RemoveSkill,
)


class ImportIn(BaseModel):
    keys: list[str]


def build_router(
    list_skills: ListSkills,
    get_skill: GetSkill,
    list_local: ListLocalSkills,
    import_local: ImportLocalSkills,
    approve: ApproveSkill,
    disable: DisableSkill,
    enable: EnableSkill,
    remove: RemoveSkill,
) -> APIRouter:
    r = APIRouter(prefix="/api/skills", tags=["skill"])

    @r.get("")
    def list_() -> list[dict[str, Any]]:
        return [asdict(v) for v in list_skills()]

    @r.get("/local")
    def local() -> list[dict[str, Any]]:
        return [asdict(v) for v in list_local()]

    @r.post("/import-local")
    async def import_(body: ImportIn) -> dict[str, Any]:
        return asdict(await import_local(body.keys))

    @r.get("/{skill_id}")
    def get(skill_id: int) -> dict[str, Any]:
        return asdict(get_skill(skill_id))

    @r.post("/{skill_id}/approve")
    async def approve_(skill_id: int) -> dict[str, Any]:
        return asdict(await approve(skill_id))

    @r.post("/{skill_id}/disable")
    async def disable_(skill_id: int) -> dict[str, Any]:
        return asdict(await disable(skill_id))

    @r.post("/{skill_id}/enable")
    async def enable_(skill_id: int) -> dict[str, Any]:
        return asdict(await enable(skill_id))

    @r.delete("/{skill_id}", status_code=204)
    async def delete(skill_id: int) -> None:
        await remove(skill_id)

    return r
