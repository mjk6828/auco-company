"""🏢 Division issue routes: the division's board, its meeting, the split and the report."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel

from ..application.divisions import (
    ApproveSplit,
    CloseDivisionIssue,
    DecidePart,
    FinishDivisionIssue,
    GetDivisionIssue,
    ListDivisionIssues,
    PostDivisionIssue,
    Recollect,
    ReviseSplit,
    StartDivisionIssue,
)


class DivisionIssueIn(BaseModel):
    title: str
    body: str = ""
    priority: str = "normal"
    office_ids: list[int] = []  # the teams taking part (empty: every team of the division, up to 4)


class NoteIn(BaseModel):
    note: str = ""  # the owner's memo (다시 회의, 다시 모으기)


class PartIn(BaseModel):
    office_id: int
    title: str
    body: str = ""
    after: list[int] = []


class SplitIn(BaseModel):
    summary: str = ""
    parts: list[PartIn]
    split_key: str  # the key of the split these edits started from


class ApproveIn(BaseModel):
    split_key: str


class DecideIn(BaseModel):
    start: bool  # true: ▶ 그래도 시작, false: 건너뛰기


@dataclass(frozen=True)
class DivisionRoutes:
    post: PostDivisionIssue
    list_issues: ListDivisionIssues
    get: GetDivisionIssue
    start: StartDivisionIssue
    revise: ReviseSplit
    approve: ApproveSplit
    decide: DecidePart
    recollect: Recollect
    finish: FinishDivisionIssue
    close: CloseDivisionIssue


def build_router(c: DivisionRoutes) -> APIRouter:
    r = APIRouter(prefix="/api", tags=["divisions"])

    @r.get("/divisions/{division_id}/issues")
    def list_(division_id: int) -> list[dict[str, Any]]:
        return [asdict(i) for i in c.list_issues(division_id)]

    @r.post("/divisions/{division_id}/issues", status_code=201)
    async def create(division_id: int, body: DivisionIssueIn) -> dict[str, Any]:
        return asdict(await c.post(division_id, body.title, body.body, body.priority, body.office_ids))

    @r.get("/division-issues/{issue_id}")
    def detail(issue_id: int) -> dict[str, Any]:
        return asdict(c.get(issue_id))

    @r.post("/division-issues/{issue_id}/start")
    async def start(issue_id: int, body: NoteIn | None = None) -> dict[str, Any]:
        return asdict(await c.start(issue_id, body.note if body else ""))

    @r.put("/division-issues/{issue_id}/split")
    async def revise(issue_id: int, body: SplitIn) -> dict[str, Any]:
        raw = body.model_dump(exclude={"split_key"})
        return asdict(await c.revise(issue_id, raw, body.split_key))

    @r.post("/division-issues/{issue_id}/split/approve")
    async def approve(issue_id: int, body: ApproveIn) -> dict[str, Any]:
        return asdict(await c.approve(issue_id, body.split_key))

    @r.post("/division-issues/{issue_id}/parts/{index}")
    async def decide(issue_id: int, index: int, body: DecideIn) -> dict[str, Any]:
        return asdict(await c.decide(issue_id, index, body.start))

    @r.post("/division-issues/{issue_id}/recollect")
    async def recollect(issue_id: int, body: NoteIn | None = None) -> dict[str, Any]:
        return asdict(await c.recollect(issue_id, body.note if body else ""))

    @r.post("/division-issues/{issue_id}/done")
    async def done(issue_id: int) -> dict[str, Any]:
        return asdict(await c.finish(issue_id))

    @r.post("/division-issues/{issue_id}/close")
    async def close(issue_id: int) -> dict[str, Any]:
        return asdict(await c.close(issue_id))

    return r
