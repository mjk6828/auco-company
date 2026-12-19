"""⏰ 예약 routes: a workflow's schedules (made and changed only from the screen)."""

from __future__ import annotations

from dataclasses import asdict
from typing import Any

from fastapi import APIRouter, Response
from pydantic import BaseModel, Field

from ..application.schedules import CreateSchedule, DeleteSchedule, ListSchedules, ScheduleIn, UpdateSchedule


class ScheduleBody(BaseModel):
    days: list[int] = Field(max_length=7)
    at: str = Field(max_length=10)
    inputs: dict[str, str] = Field(default_factory=dict, max_length=10)
    enabled: bool = True


class ScheduleEditBody(ScheduleBody):
    version: int


def _in(body: ScheduleBody) -> ScheduleIn:
    return ScheduleIn(body.days, body.at, body.inputs, body.enabled)


def build_router(
    create: CreateSchedule, update: UpdateSchedule, delete: DeleteSchedule, listing: ListSchedules
) -> APIRouter:
    r = APIRouter(prefix="/api")

    @r.get("/workflows/{workflow_id}/schedules")
    def of_workflow(workflow_id: int) -> list[dict[str, Any]]:
        return [asdict(s) for s in listing.of_workflow(workflow_id)]

    @r.get("/offices/{office_id}/schedules")
    def of_office(office_id: int) -> list[dict[str, Any]]:
        return [asdict(s) for s in listing.of_office(office_id)]

    @r.post("/workflows/{workflow_id}/schedules", status_code=201)
    async def add(workflow_id: int, body: ScheduleBody) -> dict[str, Any]:
        return asdict(await create(workflow_id, _in(body)))

    @r.put("/schedules/{schedule_id}")
    async def change(schedule_id: int, body: ScheduleEditBody) -> dict[str, Any]:
        return asdict(await update(schedule_id, body.version, _in(body)))

    @r.delete("/schedules/{schedule_id}", status_code=204)
    async def remove(schedule_id: int) -> Response:
        await delete(schedule_id)
        return Response(status_code=204)

    return r
