from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any, Optional

from fastapi import APIRouter
from pydantic import BaseModel

from ..application.use_cases import (
    AcceptSkillUpdate,
    AddFetchedSkills,
    ApproveSkill,
    CheckSkillUpdate,
    DisableSkill,
    DiscardSkillUpdate,
    EnableSkill,
    FetchSkills,
    GetSkill,
    ImportLocalSkills,
    ListLocalSkills,
    ListSkills,
    RemoveSkill,
)


class ImportIn(BaseModel):
    keys: list[str]


class FetchIn(BaseModel):
    url: str


class AddFetchedIn(BaseModel):
    paths: list[str]


class ReviewedIn(BaseModel):
    content_hash: Optional[str] = None  # the version the owner read; a different one is refused (409)


@dataclass(frozen=True)
class SkillUses:
    list_skills: ListSkills
    get_skill: GetSkill
    list_local: ListLocalSkills
    import_local: ImportLocalSkills
    fetch: FetchSkills
    add_fetched: AddFetchedSkills
    check_update: CheckSkillUpdate
    accept_update: AcceptSkillUpdate
    discard_update: DiscardSkillUpdate
    approve: ApproveSkill
    disable: DisableSkill
    enable: EnableSkill
    remove: RemoveSkill


def build_router(u: SkillUses) -> APIRouter:
    r = APIRouter(prefix="/api/skills", tags=["skill"])

    @r.get("")
    def list_() -> list[dict[str, Any]]:
        return [asdict(v) for v in u.list_skills()]

    @r.get("/local")
    def local() -> list[dict[str, Any]]:
        return [asdict(v) for v in u.list_local()]

    @r.post("/import-local")
    async def import_(body: ImportIn) -> dict[str, Any]:
        return asdict(await u.import_local(body.keys))

    @r.post("/fetch")
    async def fetch(body: FetchIn) -> dict[str, Any]:
        return asdict(await u.fetch(body.url))

    @r.post("/fetch/{token}/add")
    async def add_fetched(token: str, body: AddFetchedIn) -> dict[str, Any]:
        return asdict(await u.add_fetched(token, body.paths))

    @r.get("/{skill_id}")
    def get(skill_id: int) -> dict[str, Any]:
        return asdict(u.get_skill(skill_id))

    @r.post("/{skill_id}/check-update")
    async def check_update(skill_id: int) -> dict[str, Any]:
        return asdict(await u.check_update(skill_id))

    @r.post("/{skill_id}/accept-update")
    async def accept_update(skill_id: int, body: Optional[ReviewedIn] = None) -> dict[str, Any]:
        return asdict(await u.accept_update(skill_id, body.content_hash if body else None))

    @r.post("/{skill_id}/discard-update")
    async def discard_update(skill_id: int) -> dict[str, Any]:
        return asdict(await u.discard_update(skill_id))

    @r.post("/{skill_id}/approve")
    async def approve_(skill_id: int, body: Optional[ReviewedIn] = None) -> dict[str, Any]:
        return asdict(await u.approve(skill_id, body.content_hash if body else None))

    @r.post("/{skill_id}/disable")
    async def disable_(skill_id: int) -> dict[str, Any]:
        return asdict(await u.disable(skill_id))

    @r.post("/{skill_id}/enable")
    async def enable_(skill_id: int) -> dict[str, Any]:
        return asdict(await u.enable(skill_id))

    @r.delete("/{skill_id}", status_code=204)
    async def delete(skill_id: int) -> None:
        await u.remove(skill_id)

    return r
