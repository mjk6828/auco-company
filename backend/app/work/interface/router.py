from __future__ import annotations

from dataclasses import asdict
from typing import Any, Optional

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..application.use_cases import (
    AssignRoutine,
    AssignTask,
    CancelTask,
    CheckAgent,
    DecideApproval,
    ListApprovals,
    ListReports,
    ListTaskLogs,
    ListTasks,
    StartOfficeRoutines,
)


class TaskIn(BaseModel):
    prompt: str
    fresh_session: bool = False  # start a new claude session instead of resuming


class RoutineIn(BaseModel):
    fresh_session: bool = False


class DecisionIn(BaseModel):
    allow: bool
    remember: bool = False  # "이 명령은 항상 허용" (the employee's list)
    remember_step: bool = False  # 🔑 "이 단계에서는 늘 허용" (the recipe step's grants and this run's copy)
    remember_all: bool = False  # 🔑 "이 레시피의 모든 단계에서 늘 허용" (🌐·🏛️·📂 only)
    # what the button named: refused if it no longer fits the request, so nothing else is ever remembered
    grant: Optional[str] = Field(default=None, max_length=500)


def build_router(
    assign: AssignTask,
    assign_routine: AssignRoutine,
    start_office_routines: StartOfficeRoutines,
    cancel: CancelTask,
    list_tasks: ListTasks,
    list_reports: ListReports,
    list_logs: ListTaskLogs,
    check_agent: CheckAgent,
    list_approvals: ListApprovals,
    decide_approval: DecideApproval,
) -> APIRouter:
    r = APIRouter(prefix="/api", tags=["work"])

    @r.get("/offices/{office_id}/approvals")
    def approvals(office_id: int) -> list[dict[str, Any]]:
        """Approval requests still waiting for an answer in this office."""
        return [asdict(a) for a in list_approvals(office_id)]

    @r.post("/approvals/{approval_id}/decision")
    async def decide(approval_id: int, body: DecisionIn) -> dict[str, Any]:
        return asdict(
            await decide_approval(
                approval_id, body.allow, body.remember, body.remember_step, body.remember_all, body.grant
            )
        )

    @r.get("/health")
    async def health() -> dict[str, Any]:
        return {"ok": True, "claude": asdict(await check_agent())}

    @r.get("/employees/{employee_id}/tasks")
    def list_(employee_id: int, limit: int = 30) -> list[dict[str, Any]]:
        return [asdict(t) for t in list_tasks(employee_id, limit)]

    @r.get("/offices/{office_id}/reports")
    def reports(office_id: int, limit: int = 30) -> list[dict[str, Any]]:
        """📥 보고함: finished work of everyone in the office, newest first."""
        return [asdict(t) for t in list_reports(office_id, limit)]

    @r.post("/employees/{employee_id}/tasks", status_code=201)
    async def create(employee_id: int, body: TaskIn) -> dict[str, Any]:
        return asdict(await assign(employee_id, body.prompt, body.fresh_session))

    @r.post("/employees/{employee_id}/routine", status_code=201)
    async def routine(employee_id: int, body: Optional[RoutineIn] = None) -> dict[str, Any]:
        return asdict(await assign_routine(employee_id, body.fresh_session if body else False))

    @r.post("/offices/{office_id}/routine")
    async def morning(office_id: int) -> dict[str, Any]:
        """☀️ 모두 출근: started tasks plus who was skipped and why."""
        return asdict(await start_office_routines(office_id))

    @r.get("/tasks/{task_id}/events")
    def events(task_id: int) -> list[dict[str, Any]]:
        return [asdict(e) for e in list_logs(task_id)]

    @r.post("/tasks/{task_id}/cancel")
    async def cancel_(task_id: int) -> dict[str, bool]:
        await cancel(task_id)
        return {"ok": True}

    return r
