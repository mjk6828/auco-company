"""🐙 GitHub issue routes: list the office repository's open issues, import, refresh; post a report, close."""

from __future__ import annotations

from dataclasses import asdict
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..application.github import (
    CloseGitHubIssue,
    GetGitHubStatus,
    ImportGitHubIssues,
    ListGitHubIssues,
    PostGitHubReport,
    RefreshGitHubIssue,
)


class ImportIn(BaseModel):
    numbers: list[int] = Field(max_length=50)  # the domain allows 10; this only bounds the request


class CommentIn(BaseModel):
    body: str = Field(max_length=70_000)  # the domain allows 65,000; this only bounds the request


def build_router(
    status: GetGitHubStatus,
    list_open: ListGitHubIssues,
    import_: ImportGitHubIssues,
    refresh: RefreshGitHubIssue,
    post_report: PostGitHubReport,
    close_issue: CloseGitHubIssue,
) -> APIRouter:
    r = APIRouter(prefix="/api", tags=["github"])

    @r.get("/offices/{office_id}/github")
    async def status_(office_id: int) -> dict[str, Any]:
        return asdict(await status(office_id))

    @r.get("/offices/{office_id}/github/issues")
    async def list_(office_id: int, q: str = "") -> list[dict[str, Any]]:
        return [asdict(i) for i in await list_open(office_id, q[:500])]

    @r.post("/offices/{office_id}/github/import")
    async def import_issues(office_id: int, body: ImportIn) -> dict[str, Any]:
        return asdict(await import_(office_id, body.numbers))

    @r.post("/issues/{issue_id}/github/refresh")
    async def refresh_(issue_id: int) -> dict[str, Any]:
        return asdict(await refresh(issue_id))

    @r.post("/issues/{issue_id}/github/comment")
    async def comment_(issue_id: int, body: CommentIn) -> dict[str, Any]:
        """Writes to GitHub: only from the preview's 올리기 button. The place is the saved link, not the request."""
        return asdict(await post_report(issue_id, body.body))

    @r.post("/issues/{issue_id}/github/close")
    async def close_(issue_id: int) -> dict[str, Any]:
        """Writes to GitHub: closes the linked issue (after ✅ 완료 here)."""
        return asdict(await close_issue(issue_id))

    return r
