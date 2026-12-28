"""🧩 워크플로우 routes: saved workflows and their runs."""

from __future__ import annotations

from dataclasses import asdict
from typing import Annotated, Any, Optional

from fastapi import APIRouter, Query, Request, Response
from pydantic import BaseModel, Field

from ...shared.domain import Invalid
from ...shared.interface.http import unless_disconnected
from ..application.run_paths import PickPath
from ..application.step_grants import CheckReadiness, list_grant_kinds
from ..application.workflow_draft import CurrentIn, DraftWorkflow
from ..application.workflows import (
    CancelRun,
    ChoiceIn,
    CreateWorkflow,
    DeleteWorkflow,
    EdgeIn,
    GetRun,
    GetWorkflow,
    HandOffNode,
    ListResults,
    ListRuns,
    ListWorkflows,
    LookIn,
    NodeIn,
    PickAgain,
    RateRun,
    RetryRun,
    StartRun,
    UpdateWorkflow,
)
from ..domain.recipe_questions import Answer
from ..domain.workflow import KEEP

# request sizes: generous over the domain limits (which give the Korean messages), small enough to refuse junk
MAX_NODES_IN = 20
MAX_EDGES_IN = 40
MAX_PROMPT_IN = 8000
MAX_INPUTS_IN = 10
MAX_VALUE_IN = 40_000  # one filled-in blank (the domain gives the friendly message)
MAX_GRANTS_IN = 2000  # the domain gives the friendly message


class NodeBody(BaseModel):
    id: str = Field(max_length=40)
    employee_id: Optional[int] = None
    prompt: str = Field(default="", max_length=MAX_PROMPT_IN)
    confirm: bool = False
    x: int = 0
    y: int = 0
    # 🔑 단계 허락: left out keeps a saved step's own (a new step has none), [] clears. Bundle keys or rules an
    # approval card makes only (the domain checks every one)
    grants: Optional[list[str]] = Field(default=None, max_length=MAX_GRANTS_IN)
    choose: Optional[bool] = None  # 🙋 the owner picks one thing from the result, left out: as saved
    auto_pick: Optional[bool] = None  # ⭐ the app takes the first candidate, left out: as saved


class EdgeBody(BaseModel):
    source: str = Field(max_length=40)
    target: str = Field(max_length=40)
    when: str = Field(default="", max_length=200)  # 🔀 the condition (the domain allows 60)
    otherwise: bool = False  # 🔀 그 밖에
    again: bool = False  # ↩ 다시


class PathBody(BaseModel):
    """🔀 the owner's pick: the arrow out of the step (`target` null: none, the run goes on)."""

    source: Optional[str] = Field(default=None, max_length=40)  # the step (as in the path); must be the URL's
    target: Optional[str] = Field(max_length=40)


class HandOffBody(BaseModel):
    """🙋 on a step that asks for a pick: `choice` (1-based, of the report of `task_id`) or the owner's own `text`."""

    choice: Optional[int] = Field(default=None, ge=1, le=100)
    task_id: Optional[int] = None
    text: str = Field(default="", max_length=1000)


def _choice(body: Optional[HandOffBody]) -> Optional[ChoiceIn]:
    if body is None or (body.choice is None and not body.text.strip()):
        return None
    return ChoiceIn(body.choice, body.task_id, body.text)


class PublishToBody(BaseModel):
    kind: str = Field(max_length=40)
    branch_blank: str = Field(max_length=40)


class FieldBody(BaseModel):
    hint: str = Field(default="", max_length=500)
    example: str = Field(default="", max_length=1000)
    long: Optional[bool] = None  # 📄 긴 칸, left out: as saved


class WorkflowBody(BaseModel):
    title: str = Field(default="", max_length=200)
    nodes: list[NodeBody] = Field(max_length=MAX_NODES_IN)
    edges: list[EdgeBody] = Field(default_factory=list, max_length=MAX_EDGES_IN)
    # 📋 레시피 look: left out (an older editor) keeps what is saved
    about: Optional[str] = Field(default=None, max_length=1000)
    fields: Optional[dict[str, FieldBody]] = Field(default=None, max_length=MAX_INPUTS_IN)
    deliverable: Optional[str] = Field(default="", max_length=40)  # "": unchanged, null: the last node
    publish_stage: Optional[str] = Field(default=None, max_length=20)
    publish_to: Optional[PublishToBody] = None  # 📤 left out: unchanged, null: no target
    result_format: Optional[str] = Field(default=None, max_length=20)  # 🎁 plain / blog / youtube, left out: unchanged


class WorkflowEditBody(WorkflowBody):
    version: int


class RatingBody(BaseModel):
    rating: Optional[str] = Field(max_length=20)  # used / edited / unused, null: take it back (must be sent)


class RunBody(BaseModel):
    inputs: dict[str, Annotated[str, Field(max_length=MAX_VALUE_IN)]] = Field(
        default_factory=dict, max_length=MAX_INPUTS_IN
    )
    auto_pick: Optional[bool] = None  # ⭐ / 🙋 for this run only, left out: as the recipe says


def _look(body: WorkflowBody) -> LookIn:
    fields = None if body.fields is None else {k: (v.hint, v.example, v.long) for k, v in body.fields.items()}
    target: Any = KEEP
    if "publish_to" in body.model_fields_set:
        target = None if body.publish_to is None else (body.publish_to.kind, body.publish_to.branch_blank)
    return LookIn(body.about, fields, body.deliverable, body.publish_stage, target, body.result_format)


def _picture(body: WorkflowBody) -> tuple[list[NodeIn], list[EdgeIn]]:
    return (
        [
            NodeIn(
                n.id,
                n.employee_id,
                n.prompt,
                n.confirm,
                n.x,
                n.y,
                None if n.grants is None else tuple(n.grants),
                n.choose,
                n.auto_pick,
            )
            for n in body.nodes
        ],
        [_edge(e) for e in body.edges],
    )


def _edge(e: EdgeBody) -> EdgeIn:
    return EdgeIn(e.source, e.target, e.when, e.otherwise, e.again)


class CurrentBody(BaseModel):
    """💬 the recipe in the editor (sizes as a save; the domain checks it the same way)."""

    title: str = Field(default="", max_length=200)
    nodes: list[NodeBody] = Field(max_length=MAX_NODES_IN)
    edges: list[EdgeBody] = Field(default_factory=list, max_length=MAX_EDGES_IN)
    about: str = Field(default="", max_length=1000)
    fields: Optional[dict[str, FieldBody]] = Field(default=None, max_length=MAX_INPUTS_IN)
    deliverable: Optional[str] = Field(default=None, max_length=40)


class QuestionsBody(BaseModel):
    goal: str = Field(default="", max_length=1000)


class AnswerBody(BaseModel):
    """🙋 one answered question (one left as 잘 모르겠어요 is not sent)."""

    kind: str = Field(max_length=20)
    value: str = Field(max_length=20)
    ask: str = Field(default="", max_length=400)
    text: str = Field(max_length=1000)


class DraftBody(BaseModel):
    """✨ `goal` (+ 🙋 `answers`): a new recipe. 💬 `ask` + `current`: the recipe in the editor changed as asked."""

    goal: str = Field(default="", max_length=1000)  # above the domain's limits: the domain gives the friendly message
    ask: Optional[str] = Field(default=None, max_length=1000)
    current: Optional[CurrentBody] = None
    workflow_id: Optional[int] = None  # 💬 결과로 고치기: the saved recipe and …
    run_id: Optional[int] = None  # … its finished run the owner is looking at
    answers: list[AnswerBody] = Field(default_factory=list, max_length=10)
    long_material: bool = False  # 🙋 what the owner pastes in is long: its blank becomes a 📄 긴 칸


def build_router(
    draft: DraftWorkflow,
    create: CreateWorkflow,
    update: UpdateWorkflow,
    delete: DeleteWorkflow,
    list_workflows: ListWorkflows,
    get_workflow: GetWorkflow,
    start: StartRun,
    list_runs: ListRuns,
    list_results: ListResults,
    get_run: GetRun,
    hand_off: HandOffNode,
    pick_again: PickAgain,
    retry: RetryRun,
    cancel: CancelRun,
    rate: RateRun,
    pick: PickPath,
    readiness: CheckReadiness,
) -> APIRouter:
    r = APIRouter(prefix="/api", tags=["workflows"])

    @r.get("/grant-kinds")
    def grant_kinds() -> list[dict[str, Any]]:
        """🔑 the app's bundles a step may be granted (the editor's ＋ 허락 더하기)."""
        return [asdict(k) for k in list_grant_kinds()]

    @r.get("/workflows/{workflow_id}/readiness")
    def readiness_(workflow_id: int) -> dict[str, Any]:
        """🧪 where the recipe's last finished runs stopped to ask, and whether they still would."""
        return asdict(readiness(workflow_id))

    @r.get("/offices/{office_id}/workflows")
    def list_(office_id: int) -> list[dict[str, Any]]:
        return [asdict(x) for x in list_workflows(office_id)]

    @r.post("/offices/{office_id}/workflows/draft/questions")
    async def questions_(office_id: int, body: QuestionsBody, request: Request) -> dict[str, Any]:
        """🙋 at most three questions worth asking before ✨ drafts this goal. Nothing is saved."""
        job = draft.questions(office_id, body.goal)
        return asdict(await unless_disconnected(request, job, "질문 만들기를 멈췄어요."))

    @r.post("/offices/{office_id}/workflows/draft")
    async def draft_(office_id: int, body: DraftBody, request: Request) -> dict[str, Any]:
        """✨ 말로 짜기 (`goal`) / 💬 말로 고치기 (`ask` + `current`): a draft for the editor. Nothing is saved."""
        if body.ask is not None or body.current is not None:
            if body.ask is None or body.current is None:
                raise Invalid("고칠 말과 지금 레시피를 함께 보내 주세요.")
            c = body.current
            current = CurrentIn(
                c.title,
                [NodeIn(n.id, n.employee_id, n.prompt, n.confirm, n.x, n.y) for n in c.nodes],
                [_edge(e) for e in c.edges],
                c.about,
                None if c.fields is None else {k: (v.hint, v.example, v.long) for k, v in c.fields.items()},
                c.deliverable or None,
            )
            job = draft.revise(office_id, body.ask, current, body.workflow_id, body.run_id)
            return asdict(await unless_disconnected(request, job, "고치기를 멈췄어요."))
        answers = [Answer.of(a.kind, a.value, a.ask, a.text) for a in body.answers]
        job = draft(office_id, body.goal, answers, body.long_material)
        return asdict(await unless_disconnected(request, job, "초안 짜기를 멈췄어요."))

    @r.post("/offices/{office_id}/workflows", status_code=201)
    async def create_(office_id: int, body: WorkflowBody) -> dict[str, Any]:
        return asdict(await create(office_id, body.title, *_picture(body), _look(body)))

    @r.get("/workflows/{workflow_id}")
    def detail(workflow_id: int) -> dict[str, Any]:
        return asdict(get_workflow(workflow_id))

    @r.put("/workflows/{workflow_id}")
    async def update_(workflow_id: int, body: WorkflowEditBody) -> dict[str, Any]:
        """💾 저장: refused (409) if it changed since `version`."""
        return asdict(await update(workflow_id, body.version, body.title, *_picture(body), _look(body)))

    @r.delete("/workflows/{workflow_id}", status_code=204)
    async def delete_(workflow_id: int) -> Response:
        await delete(workflow_id)
        return Response(status_code=204)

    @r.post("/workflows/{workflow_id}/runs", status_code=201)
    async def run_(workflow_id: int, body: RunBody) -> dict[str, Any]:
        """▶ 실행: the first nodes are queued right away."""
        return asdict(await start(workflow_id, body.inputs, auto_pick=body.auto_pick))

    @r.get("/offices/{office_id}/runs")
    def runs_(office_id: int) -> list[dict[str, Any]]:
        """The office's latest runs, newest first."""
        return [asdict(x) for x in list_runs(office_id)]

    @r.get("/offices/{office_id}/results")
    def results_(
        office_id: int,
        q: str = Query(default="", max_length=100),
        before: Optional[int] = Query(default=None, ge=1, le=2**53),
    ) -> dict[str, Any]:
        """🎁 결과물 보관함: finished results by title, newest first, a page at a time."""
        return asdict(list_results(office_id, q, before))

    @r.get("/runs/{run_id}")
    def run_detail(run_id: int) -> dict[str, Any]:
        return asdict(get_run(run_id))

    @r.post("/runs/{run_id}/nodes/{node_id}/hand-off")
    async def hand_off_(run_id: int, node_id: str, body: Optional[HandOffBody] = None) -> dict[str, Any]:
        """▶ 넘기기: the owner saw the node's result (🙋 and picked from it); the nodes after it may start."""
        return asdict(await hand_off(run_id, node_id, _choice(body)))

    @r.post("/runs/{run_id}/nodes/{node_id}/pick-again", status_code=201)
    async def pick_again_(run_id: int, node_id: str, body: HandOffBody) -> dict[str, Any]:
        """🙋 다른 후보로 또 하기: a new run that goes on from another pick (409 while the recipe is working)."""
        return asdict(await pick_again(run_id, node_id, _choice(body)))

    @r.post("/runs/{run_id}/paths/{node_id}")
    async def pick_(run_id: int, node_id: str, body: PathBody) -> dict[str, Any]:
        """🔀 직접 고르기: the owner picks the path of a 갈림길 step (409 when it isn't waiting for one)."""
        if body.source is not None and body.source != node_id:
            raise Invalid("고를 수 있는 길이 아니에요.")
        return asdict(await pick(run_id, node_id, body.target))

    @r.put("/runs/{run_id}/rating")
    async def rate_(run_id: int, body: RatingBody) -> dict[str, Any]:
        """📋 👍 그대로 썼어요 / ✏️ 고쳐서 썼어요 / 👎 못 썼어요 on a finished run."""
        return asdict(await rate(run_id, body.rating))

    @r.post("/runs/{run_id}/retry")
    async def retry_(run_id: int) -> dict[str, Any]:
        """🔁 실패한 곳부터 다시."""
        return asdict(await retry(run_id))

    @r.post("/runs/{run_id}/cancel")
    async def cancel_(run_id: int) -> dict[str, Any]:
        """■ 그만하기."""
        return asdict(await cancel(run_id))

    return r
