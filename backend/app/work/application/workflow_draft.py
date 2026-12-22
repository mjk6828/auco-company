"""✨ 말로 짜기: a recipe draft for a one-line goal, with the office's own employees. 💬 말로 고치기: the recipe in the
editor (saved or not) changed as the owner asked. Never saved: the editor shows the answer, and the owner reads,
changes and presses 저장 (`CreateWorkflow` / `UpdateWorkflow` check it again). Publishing settings are not touched,
and 💬 never changes the 결과물 모양 (`result_format` null: the editor keeps its own; ✨ only suggests one).

🙋 먼저 물어보고 짜기: `questions` asks claude which few questions are worth asking; the browser sends the answers back
with the goal (nothing is kept here).

Docs: docs/specs/2026-12-19-workflow-draft.md, docs/specs/2026-12-20-talk-recipe.md,
docs/specs/2026-12-23-ask-first.md
"""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from dataclasses import asdict, dataclass, field, replace
from typing import Any, Optional

from ...shared.domain import Conflict, Invalid, NotFound, Unavailable
from ..domain import recipe_questions, workflow_draft
from ..domain.ports import Ask, MemberDirectory, RunRepository, TaskRepository, WorkplaceDirectory
from ..domain.recipe_questions import Answer
from ..domain.task import TaskStatus
from ..domain.usage import UsageKind, UsageTag
from ..domain.workflow import Workflow
from ..domain.workflow_run import RunStatus
from .ask_once import NO_CLAUDE
from .workflows import EdgeIn, LookIn, NodeIn, _picture, _present

BUSY = "이미 초안을 그리고 있어요. 끝나면 다시 눌러 주세요."
NOBODY = "먼저 직원을 채용해 주세요. 초안은 이 사무실 직원으로만 그려요."
STRANGER = "지금 레시피에 이 사무실에 없는 직원이 있어요. 담당을 다시 골라 주세요."
NO_RUN = "이 레시피의 끝난 실행만 보고 고칠 수 있어요."
UNTITLED = "새 레시피"
DRAFT_TIMEOUT_S = 120.0  # 💬 고치기 sends the whole recipe
QUESTIONS_TIMEOUT_S = 60.0


@dataclass(frozen=True)
class CurrentIn:
    """💬 the recipe in the editor as the browser has it (maybe not saved yet)."""

    title: str
    nodes: list[NodeIn]
    edges: list[EdgeIn]
    about: str = ""
    fields: Optional[dict[str, tuple[str, str]]] = None  # blank → (hint, example)
    deliverable: Optional[str] = None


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
    about: str
    fields: dict[str, dict[str, str]]  # blank → {hint, example}
    deliverable: Optional[str]
    changes: list[str]
    result_format: Optional[str] = None  # ✨ suggested 결과물 모양; 💬 null: keep the editor's
    because: list[dict[str, str]] = field(default_factory=list)  # 🙋 {kind, node_id, text}


@dataclass(frozen=True)
class QuestionsView:
    questions: list[dict[str, Any]]
    fallback: bool  # claude could not make any: these are the app's own


def _view(d: workflow_draft.Draft) -> WorkflowDraftView:
    return WorkflowDraftView(
        title=d.title,
        nodes=[DraftNodeView(n.id, n.employee_id or 0, n.prompt, n.confirm, n.x, n.y) for n in d.nodes],
        edges=[
            {"source": e.source, "target": e.target, "when": e.when, "otherwise": e.otherwise, "again": e.again}
            for e in d.edges
        ],
        blanks=d.blanks,
        advice=d.advice,
        about=d.about,
        fields={k: {"hint": g.hint, "example": g.example, "long": g.long} for k, g in d.fields.items()},
        deliverable=d.deliverable,
        changes=d.changes,
        result_format=d.result_format,
        because=[asdict(b) for b in d.because],
    )


class DraftWorkflow:
    """One draft at a time for the whole app (a draft is a claude run the owner waits for)."""

    def __init__(
        self,
        ask: Ask,
        members: MemberDirectory,
        workplaces: WorkplaceDirectory,
        runs: Optional[RunRepository] = None,
        tasks: Optional[TaskRepository] = None,
        ask_questions: Optional[Ask] = None,
    ) -> None:
        self.ask_questions = ask_questions or ask
        self.ask, self.members, self.workplaces = ask, members, workplaces
        self.runs, self.tasks = runs, tasks
        self._busy = asyncio.Lock()

    async def questions(self, office_id: int, goal: str) -> QuestionsView:
        """🙋 what to ask before drafting. claude failing is no reason to stop the owner: the app's own then."""
        if self.workplaces.find(office_id) is None:
            raise NotFound("사무실을 찾을 수 없어요.")
        checked = workflow_draft.goal_text(goal)
        team = self.members.members_of(office_id)
        if not team:
            raise Invalid(NOBODY)
        if self._busy.locked():
            raise Conflict(BUSY)
        async with self._busy:
            try:
                raw = await self.ask_questions(
                    recipe_questions.SYSTEM,
                    recipe_questions.prompt(checked, team),
                    recipe_questions.SCHEMA,
                    tag=UsageTag(UsageKind.DRAFT, office_id=office_id),
                )
                return QuestionsView([asdict(q) for q in recipe_questions.read(raw)], fallback=False)
            except Unavailable as e:
                if str(e) == NO_CLAUDE:  # the draft could not be made either: say so before the owner answers
                    raise
                return QuestionsView([asdict(q) for q in recipe_questions.FALLBACK], fallback=True)

    async def __call__(
        self, office_id: int, goal: str, answers: Sequence[Answer] = (), long_material: bool = False
    ) -> WorkflowDraftView:
        if self.workplaces.find(office_id) is None:
            raise NotFound("사무실을 찾을 수 없어요.")
        checked = workflow_draft.goal_text(goal)
        said = recipe_questions.check_answers(answers)
        team = self.members.members_of(office_id)
        if not team:
            raise Invalid(NOBODY)
        if self._busy.locked():
            raise Conflict(BUSY)
        async with self._busy:
            raw = await self.ask(
                workflow_draft.new_system(said),
                workflow_draft.prompt(checked, team, said),
                workflow_draft.ANSWERED_SCHEMA if said else workflow_draft.SCHEMA,
                tag=UsageTag(UsageKind.DRAFT, office_id=office_id),
            )
            return _view(workflow_draft.read(raw, team, answers=said, long_material=long_material))

    def _look(self, office_id: int, workflow_id: Optional[int], run_id: int) -> workflow_draft.RunLook:
        """💬 결과로 고치기: a finished run of this recipe, with every step's latest result."""
        run = self.runs.get(run_id) if self.runs is not None else None
        if (
            run is None
            or self.tasks is None
            or run.office_id != office_id
            or workflow_id is None
            or run.workflow_id != workflow_id
            or run.status is not RunStatus.DONE
        ):
            raise Invalid(NO_RUN)
        tasks = self.tasks.list_by_run(run_id)
        final = run.result_node()
        steps = []
        for nid in run.order():
            done = [t for t in tasks if t.node_id == nid and t.status is TaskStatus.DONE]
            who = run.node(nid).employee_id
            m = self.members.find(who) if who is not None else None
            steps.append(
                workflow_draft.StepResult(
                    nid, m.name if m else "?", (done[-1].result or "") if done else "", nid == final
                )
            )
        return workflow_draft.RunLook(steps, run.rating.value if run.rating else None)

    async def revise(
        self,
        office_id: int,
        ask: str,
        current: CurrentIn,
        workflow_id: Optional[int] = None,
        run_id: Optional[int] = None,
    ) -> WorkflowDraftView:
        """💬 the recipe in the editor changed as asked. It is checked like a save first (a bad one is 400).
        `run_id`: a finished run of the recipe `workflow_id` whose results the owner is looking at."""
        if self.workplaces.find(office_id) is None:
            raise NotFound("사무실을 찾을 수 없어요.")
        checked = workflow_draft.ask_text(ask)
        team = self.members.members_of(office_id)
        if not team:
            raise Invalid(NOBODY)
        present = {m.id for m in team}
        if any(n.employee_id is not None and n.employee_id not in present for n in current.nodes):
            raise Invalid(STRANGER)
        # 🔑 a draft never sees a step's grants: the editor keeps them by step id
        nodes, edges = _picture([replace(n, grants=None) for n in current.nodes], current.edges, present)
        wf = Workflow.create(office_id, current.title.strip() or UNTITLED, nodes, edges)
        _present(wf, LookIn(current.about, current.fields, current.deliverable))
        look = self._look(office_id, workflow_id, run_id) if run_id is not None else None
        if self._busy.locked():
            raise Conflict(BUSY)
        async with self._busy:
            prompt = workflow_draft.revise_prompt(checked, wf, team, look)
            tag = UsageTag(UsageKind.DRAFT, office_id=office_id, workflow_id=workflow_id)
            raw = await self.ask(workflow_draft.SYSTEM, prompt, workflow_draft.SCHEMA, tag=tag)
            return _view(workflow_draft.read(raw, team, wf))
