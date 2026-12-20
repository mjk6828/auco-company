"""🎁 꾸러미 routes."""

from __future__ import annotations

from dataclasses import asdict
from typing import Any, Optional

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..application.use_cases import DraftKit, InstallKit, KitPreview, ListKits
from ..domain.kit import kit_doc


class InstallBody(BaseModel):
    name: str = Field(default="", max_length=200)
    icon: str = Field(default="", max_length=50)
    brief: Optional[str] = Field(default=None, max_length=5000)  # null: the kit's own memo
    workdir: Optional[str] = Field(default=None, max_length=4000)  # null: a new folder under the work root


class DocInstallBody(InstallBody):
    kit: dict[str, Any]  # the kit as the preview shows it, changed by the owner (a ✨ draft)


class DraftBody(BaseModel):
    goal: str = Field(max_length=2000)


def kit_json(p: KitPreview, with_doc: bool = False) -> dict[str, Any]:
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
            {
                "title": r.title,
                "about": r.about,
                "steps": len(r.nodes),
                "fields": list(r.fields),
                "publish": r.publish_stage if r.publish_to else "ready",  # 📤
            }
            for r in k.recipes
        ],
        **({"doc": kit_doc(k)} if with_doc else {}),
    }


def build_router(list_kits: ListKits, install: InstallKit, draft: DraftKit) -> APIRouter:
    r = APIRouter(prefix="/api/kits", tags=["kit"])

    @r.get("")
    def list_() -> list[dict[str, Any]]:
        return [kit_json(p) for p in list_kits()]

    @r.post("/draft")
    async def draft_(body: DraftBody) -> dict[str, Any]:
        """✨ 말로 만들기: a draft for the preview; nothing is made."""
        d = await draft(body.goal)
        return {
            "kit": kit_json(d.preview, with_doc=True),
            "schedule": {"days": d.schedule[0], "at": d.schedule[1]} if d.schedule else None,
            "advice": d.advice,
        }

    @r.post("/install", status_code=201)
    async def install_doc(body: DocInstallBody) -> dict[str, Any]:
        """만들기 for a kit the owner saw and changed in the preview: checked like a kit file."""
        return asdict(await install.from_doc(body.kit, body.name, body.icon or None, body.brief, body.workdir))

    @r.post("/{kit_id}/install", status_code=201)
    async def install_(kit_id: str, body: InstallBody) -> dict[str, Any]:
        """만들기: nothing is made before the owner presses it on the preview."""
        return asdict(await install(kit_id, body.name, body.icon or None, body.brief, body.workdir))

    return r
