"""💰 사용량 routes: read what claude used, and the app-wide daily alert (the only thing written here)."""

from __future__ import annotations

from dataclasses import asdict
from typing import Any, Optional

from fastapi import APIRouter
from pydantic import BaseModel, StrictFloat, StrictInt

from ..application.usage import (
    GetRunUsage,
    ListRecipeUsage,
    SetUsageAlert,
    SummarizeUsage,
)


class AlertBody(BaseModel):
    daily_usd: Optional[StrictFloat | StrictInt] = None  # None: off; true is not $1


def build_router(
    summarize: SummarizeUsage, run_usage: GetRunUsage, recipe_usage: ListRecipeUsage, set_alert: SetUsageAlert
) -> APIRouter:
    r = APIRouter(prefix="/api")

    @r.get("/usage")
    def summary(
        office_id: Optional[int] = None,
        days: int = 7,
        tz: int = 0,
    ) -> dict[str, Any]:
        return asdict(summarize(office_id, days, tz))

    @r.get("/usage/alert")
    def alert(tz: int = 0) -> dict[str, Any]:
        return asdict(summarize.alert_view(tz))

    @r.put("/usage/alert")
    def change_alert(body: AlertBody, tz: int = 0) -> dict[str, Any]:
        summarize.check_tz(tz)  # before anything is written
        set_alert(body.daily_usd)
        return asdict(summarize.alert_view(tz))

    @r.get("/runs/{run_id}/usage")
    def of_run(run_id: int) -> dict[str, Any]:
        return asdict(run_usage(run_id))

    @r.get("/offices/{office_id}/recipe-usage")
    def of_recipes(office_id: int) -> list[dict[str, Any]]:
        return [asdict(x) for x in recipe_usage(office_id)]

    return r
