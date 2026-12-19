"""🧩 워크플로우 routes: saved workflows and their runs."""

from __future__ import annotations

from dataclasses import asdict
from typing import Any, Optional

from fastapi import APIRouter, Response
from pydantic import BaseModel, Field

from ..application.workflows import (
    CancelRun,
    CreateWorkflow,
    DeleteWorkflow,
    EdgeIn,
    GetRun,
    GetWorkflow,
    HandOffNode,
    ListRuns,
    ListWorkflows,
    NodeIn,
    RetryRun,
    StartRun,
    UpdateWorkflow,
)

# request sizes: generous over the domain limits (which give the Korean messages), small enough to refuse junk
MAX_NODES_IN = 20
MAX_EDGES_IN = 40
MAX_PROMPT_IN = 8000
MAX_INPUTS_IN = 10


class NodeBody(BaseModel):
    id: str = Field(max_length=40)
    employee_id: Optional[int] = None
    prompt: str = Field(default="", max_length=MAX_PROMPT_IN)
    confirm: bool = False
    x: int = 0
    y: int = 0


class EdgeBody(BaseModel):
    source: str = Field(max_length=40)
    target: str = Field(max_length=40)


class WorkflowBody(BaseModel):
    title: str = Field(default="", max_length=200)
    nodes: list[NodeBody] = Field(max_length=MAX_NODES_IN)
    edges: list[EdgeBody] = Field(default_factory=list, max_length=MAX_EDGES_IN)


class WorkflowEditBody(WorkflowBody):
    version: int


class RunBody(BaseModel):
    inputs: dict[str, str] = Field(default_factory=dict, max_length=MAX_INPUTS_IN)


def _picture(body: WorkflowBody) -> tuple[list[NodeIn], list[EdgeIn]]:
    return (
        [NodeIn(n.id, n.employee_id, n.prompt, n.confirm, n.x, n.y) for n in body.nodes],
        [EdgeIn(e.source, e.target) for e in body.edges],
    )


def build_router(
    create: CreateWorkflow,
    update: UpdateWorkflow,
    delete: DeleteWorkflow,
    list_workflows: ListWorkflows,
    get_workflow: GetWorkflow,
    start: StartRun,
    list_runs: ListRuns,
    get_run: GetRun,
    hand_off: HandOffNode,
    retry: RetryRun,
    cancel: CancelRun,
) -> APIRouter:
    r = APIRouter(prefix="/api", tags=["workflows"])

    @r.get("/offices/{office_id}/workflows")
    def list_(office_id: int) -> list[dict[str, Any]]:
        return [asdict(x) for x in list_workflows(office_id)]

    @r.post("/offices/{office_id}/workflows", status_code=201)
    async def create_(office_id: int, body: WorkflowBody) -> dict[str, Any]:
        return asdict(await create(office_id, body.title, *_picture(body)))

    @r.get("/workflows/{workflow_id}")
    def detail(workflow_id: int) -> dict[str, Any]:
        return asdict(get_workflow(workflow_id))

    @r.put("/workflows/{workflow_id}")
    async def update_(workflow_id: int, body: WorkflowEditBody) -> dict[str, Any]:
        """💾 저장: refused (409) if it changed since `version`."""
        return asdict(await update(workflow_id, body.version, body.title, *_picture(body)))

    @r.delete("/workflows/{workflow_id}", status_code=204)
    async def delete_(workflow_id: int) -> Response:
        await delete(workflow_id)
        return Response(status_code=204)

    @r.post("/workflows/{workflow_id}/runs", status_code=201)
    async def run_(workflow_id: int, body: RunBody) -> dict[str, Any]:
        """▶ 실행: the first nodes are queued right away."""
        return asdict(await start(workflow_id, body.inputs))

    @r.get("/offices/{office_id}/runs")
    def runs_(office_id: int) -> list[dict[str, Any]]:
        """The office's latest runs, newest first."""
        return [asdict(x) for x in list_runs(office_id)]

    @r.get("/runs/{run_id}")
    def run_detail(run_id: int) -> dict[str, Any]:
        return asdict(get_run(run_id))

    @r.post("/runs/{run_id}/nodes/{node_id}/hand-off")
    async def hand_off_(run_id: int, node_id: str) -> dict[str, Any]:
        """▶ 넘기기: the owner saw the node's result; the nodes after it may start."""
        return asdict(await hand_off(run_id, node_id))

    @r.post("/runs/{run_id}/retry")
    async def retry_(run_id: int) -> dict[str, Any]:
        """🔁 실패한 곳부터 다시."""
        return asdict(await retry(run_id))

    @r.post("/runs/{run_id}/cancel")
    async def cancel_(run_id: int) -> dict[str, Any]:
        """■ 그만하기."""
        return asdict(await cancel(run_id))

    return r
