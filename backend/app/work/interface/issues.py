"""Issue board routes (📌)."""

from __future__ import annotations

from dataclasses import asdict
from typing import Any, Optional

from fastapi import APIRouter
from pydantic import BaseModel

from ..application.issues import (
    ApprovePlan,
    CloseIssue,
    EditIssue,
    FinishIssue,
    GetIssue,
    ListIssues,
    PostIssue,
    RethinkIssue,
    RevisePlan,
    StartIssue,
)


class IssueIn(BaseModel):
    title: str
    body: str = ""
    priority: str = "normal"


class StartIn(BaseModel):
    rounds: int = 1  # opinion rounds (1-2)


class RethinkIn(BaseModel):
    note: str = ""  # the owner's memo for the next meeting


class PlanItemIn(BaseModel):
    assignee_id: int
    prompt: str
    after: list[int] = []


class PlanIn(BaseModel):
    summary: str = ""
    tasks: list[PlanItemIn]
    plan_key: str  # `plan.key` of the plan these edits started from


class ApproveIn(BaseModel):
    plan_key: str  # the `plan.key` of the plan the owner saw


class IssuePatch(BaseModel):
    title: Optional[str] = None
    body: Optional[str] = None
    priority: Optional[str] = None


def build_router(
    post: PostIssue,
    edit: EditIssue,
    list_issues: ListIssues,
    get: GetIssue,
    close: CloseIssue,
    start: StartIssue,
    rethink: RethinkIssue,
    revise: RevisePlan,
    approve: ApprovePlan,
    finish: FinishIssue,
) -> APIRouter:
    r = APIRouter(prefix="/api", tags=["issues"])

    @r.get("/offices/{office_id}/issues")
    def list_(office_id: int, status: Optional[str] = None) -> list[dict[str, Any]]:
        return [asdict(i) for i in list_issues(office_id, status)]

    @r.post("/offices/{office_id}/issues", status_code=201)
    async def create(office_id: int, body: IssueIn) -> dict[str, Any]:
        return asdict(await post(office_id, body.title, body.body, body.priority))

    @r.get("/issues/{issue_id}")
    def detail(issue_id: int) -> dict[str, Any]:
        return asdict(get(issue_id))

    @r.patch("/issues/{issue_id}")
    async def patch(issue_id: int, body: IssuePatch) -> dict[str, Any]:
        return asdict(await edit(issue_id, body.title, body.body, body.priority))

    @r.post("/issues/{issue_id}/start")
    async def start_(issue_id: int, body: StartIn) -> dict[str, Any]:
        """📋 이슈 처리: the lead takes it to the meeting room."""
        return asdict(await start(issue_id, body.rounds))

    @r.post("/issues/{issue_id}/rethink")
    async def rethink_(issue_id: int, body: RethinkIn) -> dict[str, Any]:
        return asdict(await rethink(issue_id, body.note))

    @r.put("/issues/{issue_id}/plan")
    async def revise_(issue_id: int, body: PlanIn) -> dict[str, Any]:
        """✏️ the owner's edit of the plan (checked like the lead's)."""
        return asdict(await revise(issue_id, body.model_dump(exclude={"plan_key"}), body.plan_key))

    @r.post("/issues/{issue_id}/plan/approve")
    async def approve_(issue_id: int, body: ApproveIn) -> dict[str, Any]:
        """▶ 진행: the plan runs only after this, and only if it is still the plan the owner saw."""
        return asdict(await approve(issue_id, body.plan_key))

    @r.post("/issues/{issue_id}/done")
    async def done_(issue_id: int) -> dict[str, Any]:
        return asdict(await finish(issue_id))

    @r.post("/issues/{issue_id}/close")
    async def close_(issue_id: int) -> dict[str, Any]:
        return asdict(await close(issue_id))

    return r
