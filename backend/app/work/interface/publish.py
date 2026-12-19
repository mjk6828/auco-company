"""📤 발행 routes: preview and publish a finished run, a recipe's record, 🤖 on/off."""

from __future__ import annotations

from dataclasses import asdict
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..application.publish import ListPublications, PreviewPublish, PublishRun, TurnAutoPublishing
from ..application.workflows import workflow_view


class PublishBody(BaseModel):
    title: str = Field(max_length=1000)  # above the domain's limits: the domain gives the friendly message
    body: str = Field(default="", max_length=70_000)


class AutoBody(BaseModel):
    on: bool


def build_router(
    preview: PreviewPublish, publish: PublishRun, record: ListPublications, auto: TurnAutoPublishing
) -> APIRouter:
    r = APIRouter(prefix="/api", tags=["publish"])

    @r.get("/runs/{run_id}/publish")
    async def preview_(run_id: int) -> dict[str, Any]:
        """📤 where 올리기 would go and the default title and body (nothing is sent)."""
        return asdict(await preview(run_id))

    @r.post("/runs/{run_id}/publish", status_code=201)
    async def publish_(run_id: int, body: PublishBody) -> dict[str, Any]:
        """📤 올리기: only when the owner pressed it on the preview."""
        return asdict(await publish(run_id, body.title, body.body))

    @r.get("/workflows/{workflow_id}/publications")
    def record_(workflow_id: int) -> dict[str, Any]:
        return asdict(record(workflow_id))

    @r.put("/workflows/{workflow_id}/auto-publish")
    async def auto_(workflow_id: int, body: AutoBody) -> dict[str, Any]:
        """🤖 on only after the app suggested it; off any time."""
        return asdict(workflow_view(await auto(workflow_id, body.on)))

    return r
