"""✏️ 글 고치기 route."""

from __future__ import annotations

from dataclasses import asdict
from typing import Any, Optional

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..application.result_edits import EditResult


class EditBody(BaseModel):
    text: Optional[str] = Field(max_length=100_000)  # above the domain's limit: the domain gives the friendly message
    base: Optional[str] = Field(max_length=40)


def build_router(edit: EditResult) -> APIRouter:
    r = APIRouter(prefix="/api", tags=["result edits"])

    @r.put("/runs/{run_id}/edit")
    async def edit_(run_id: int, body: EditBody) -> dict[str, Any]:
        """✏️ the owner's version of the 결과물 (`text` null: back to the original). 409 if it changed since `base`."""
        saved = await edit(run_id, body.text, body.base)
        return {"edited": asdict(saved) if saved else None}

    return r
