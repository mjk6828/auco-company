"""✨ AI로 그리기: a workflow draft for a one-line goal, drawn with the office's own employees. Never saved: the editor
opens it as a new picture, and the owner reads, changes and presses 저장 (`CreateWorkflow` checks it again).

Docs: docs/specs/2026-12-19-workflow-draft.md
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from ...shared.domain import Conflict, Invalid, NotFound
from ..domain import workflow_draft
from ..domain.ports import MemberDirectory, WorkplaceDirectory

# AskOnce: (system, prompt, json schema) → the answer's JSON text; talk-only, no tools, an empty temporary folder
Ask = Callable[[str, str, str], Awaitable[str]]

BUSY = "이미 초안을 그리고 있어요. 끝나면 다시 눌러 주세요."
NOBODY = "먼저 직원을 채용해 주세요. 초안은 이 사무실 직원으로만 그려요."


@dataclass(frozen=True)
class DraftNodeView:
    id: str
    employee_id: int
    prompt: str
    confirm: bool
    x: int
    y: int


@dataclass(frozen=True)
class WorkflowDraftView:
    title: str
    nodes: list[DraftNodeView]
    edges: list[dict[str, Any]]
    blanks: list[str]
    advice: str


class DraftWorkflow:
    """One draft at a time for the whole app (a draft is a claude run the owner waits for)."""

    def __init__(self, ask: Ask, members: MemberDirectory, workplaces: WorkplaceDirectory) -> None:
        self.ask, self.members, self.workplaces = ask, members, workplaces
        self._busy = asyncio.Lock()

    async def __call__(self, office_id: int, goal: str) -> WorkflowDraftView:
        if self.workplaces.find(office_id) is None:
            raise NotFound("사무실을 찾을 수 없어요.")
        checked = workflow_draft.goal_text(goal)
        team = self.members.members_of(office_id)
        if not team:
            raise Invalid(NOBODY)
        if self._busy.locked():
            raise Conflict(BUSY)
        async with self._busy:
            raw = await self.ask(workflow_draft.SYSTEM, workflow_draft.prompt(checked, team), workflow_draft.SCHEMA)
            d = workflow_draft.read(raw, team)
            return WorkflowDraftView(
                title=d.title,
                nodes=[DraftNodeView(n.id, n.employee_id or 0, n.prompt, n.confirm, n.x, n.y) for n in d.nodes],
                edges=[{"source": e.source, "target": e.target} for e in d.edges],
                blanks=d.blanks,
                advice=d.advice,
            )
