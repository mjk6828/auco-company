"""🔗 이어 달리기 routes."""

from __future__ import annotations

from dataclasses import asdict
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..application.relays import (
    CancelRelay,
    GetRelay,
    HandOffRelay,
    ListRelays,
    RetryRelayStep,
    StartRelay,
    StepIn,
)

# request sizes: generous over the domain limits (which give the Korean messages), small enough to refuse junk
MAX_STEPS_IN = 10
MAX_PROMPT_IN = 8000


class RelayStepIn(BaseModel):
    employee_id: int
    prompt: str = Field(max_length=MAX_PROMPT_IN)


class RelayIn(BaseModel):
    title: str = Field(default="", max_length=200)
    steps: list[RelayStepIn] = Field(max_length=MAX_STEPS_IN)
    confirm_each: bool = False


def build_router(
    start: StartRelay,
    list_relays: ListRelays,
    get: GetRelay,
    hand_off: HandOffRelay,
    retry: RetryRelayStep,
    cancel: CancelRelay,
) -> APIRouter:
    r = APIRouter(prefix="/api", tags=["relays"])

    @r.get("/offices/{office_id}/relays")
    def list_(office_id: int) -> list[dict[str, Any]]:
        """The office's latest relays, newest first."""
        return [asdict(x) for x in list_relays(office_id)]

    @r.post("/offices/{office_id}/relays", status_code=201)
    async def create(office_id: int, body: RelayIn) -> dict[str, Any]:
        """🏃 출발: the first step is queued right away."""
        steps = [StepIn(s.employee_id, s.prompt) for s in body.steps]
        return asdict(await start(office_id, body.title, steps, body.confirm_each))

    @r.get("/relays/{relay_id}")
    def detail(relay_id: int) -> dict[str, Any]:
        return asdict(get(relay_id))

    @r.post("/relays/{relay_id}/hand-off")
    async def hand_off_(relay_id: int) -> dict[str, Any]:
        """▶ 넘기기: the owner saw the result; the next step starts."""
        return asdict(await hand_off(relay_id))

    @r.post("/relays/{relay_id}/retry")
    async def retry_(relay_id: int) -> dict[str, Any]:
        """🔁 이 단계부터 다시."""
        return asdict(await retry(relay_id))

    @r.post("/relays/{relay_id}/cancel")
    async def cancel_(relay_id: int) -> dict[str, Any]:
        """■ 그만하기."""
        return asdict(await cancel(relay_id))

    return r
