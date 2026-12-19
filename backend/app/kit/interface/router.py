"""🎁 꾸러미 routes."""

from __future__ import annotations

from dataclasses import asdict
from typing import Any, Optional

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..application.use_cases import InstallKit, KitPreview, ListKits


class InstallBody(BaseModel):
    name: str = Field(default="", max_length=200)
    icon: str = Field(default="", max_length=50)
    brief: Optional[str] = Field(default=None, max_length=5000)  # null: the kit's own memo
    workdir: Optional[str] = Field(default=None, max_length=4000)  # null: a new folder under the work root


def kit_json(p: KitPreview) -> dict[str, Any]:
    k = p.kit
    return {
        "id": k.id,
        "icon": k.icon,
        "name": k.name,
        "goal": k.goal,
        "brief": k.brief,
        "own_folder": k.own_folder,
        "folder": p.folder,
        "roles": [
            {
                "name": r.name,
                "role": r.role,
                "emoji": r.emoji,
                "model": r.model,
                "access": r.access,
                "access_label": p.access_labels.get(r.access, r.access),
            }
            for r in k.roles
        ],
        "recipes": [
            {"title": r.title, "about": r.about, "steps": len(r.nodes), "fields": list(r.fields)} for r in k.recipes
        ],
    }


def build_router(list_kits: ListKits, install: InstallKit) -> APIRouter:
    r = APIRouter(prefix="/api/kits", tags=["kit"])

    @r.get("")
    def list_() -> list[dict[str, Any]]:
        return [kit_json(p) for p in list_kits()]

    @r.post("/{kit_id}/install", status_code=201)
    async def install_(kit_id: str, body: InstallBody) -> dict[str, Any]:
        """만들기: nothing is made before the owner presses it on the preview."""
        return asdict(await install(kit_id, body.name, body.icon or None, body.brief, body.workdir))

    return r
