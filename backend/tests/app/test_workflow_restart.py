"""After a restart (no browser yet): a node that was cut off fails, one that ended unheard moves its run on, one
still queued goes on by itself, one never queued fails, and a run never started starts."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path

from app.migrate import upgrade_db
from app.shared.events import EventBus
from app.shared.infrastructure.db import Database
from app.work.application.workflows import RESTARTED, AdvanceRun
from app.work.domain.task import Task, TaskKind
from app.work.domain.workflow import Edge, Node, Workflow
from app.work.domain.workflow_run import NodeState, RunStatus, WorkflowRun
from app.work.infrastructure.repository import SqlTaskRepository
from app.work.infrastructure.workflows import SqlRunRepository

from .test_issue_after_leaving import LEAD, Queue, Staff

TORI = replace(LEAD, id=2, name="토리", is_lead=False)


def test_after_restart(tmp_path: Path):
    db = Database(tmp_path)
    upgrade_db(db.engine)
    runs, tasks = SqlRunRepository(db), SqlTaskRepository(db)
    advance = AdvanceRun(runs, tasks, Staff(LEAD, TORI), Queue(), EventBus())
    wf = Workflow.create(1, "흐름", [Node.of("a", 1, "a 일"), Node.of("b", 2, "b 일")], [Edge("a", "b")])

    def started(state: str) -> WorkflowRun:
        r = WorkflowRun.start(wf, {}, {1, 2})
        r.begin("a")
        runs.add(r)
        if state == "none":
            return r
        t = tasks.add(Task.assign(1, 1, "a 일", TaskKind.WORKFLOW, run_id=r.id, node_id="a"))
        if state in ("cut", "done"):
            t.start()
            if state == "cut":
                t.fail("서버가 재시작되어 중단되었어요.")  # what RecoverWork did to the running one
            else:
                t.complete("a 했어요", None)  # saved DONE, then the server stopped before the run heard of it
            tasks.save(t)
        return r

    cut, queued, done, none = started("cut"), started("queued"), started("done"), started("none")
    fresh = runs.add(WorkflowRun.start(wf, {}, {1, 2}))  # stored, then cut off before anything was queued
    out = advance.after_restart()
    got = runs.get(cut.id)
    assert (got.status, got.failure) == (
        RunStatus.FAILED,
        "하나의 업무가 실패했어요. (서버가 재시작되어 중단되었어요.)",
    )
    assert runs.get(queued.id).states["a"] is NodeState.RUNNING
    assert runs.get(done.id).states == {"a": NodeState.DONE, "b": NodeState.RUNNING}
    assert (runs.get(none.id).status, runs.get(none.id).failure) == (RunStatus.FAILED, RESTARTED)
    assert runs.get(fresh.id).states["a"] is NodeState.RUNNING
    assert sorted((t.run_id, t.node_id, t.employee_id) for t in out) == [(done.id, "b", 2), (fresh.id, "a", 1)]
    assert "a 했어요" in next(t for t in out if t.run_id == done.id).prompt


def test_a_path_pick_cut_off_by_a_restart_is_left_to_the_owner(tmp_path: Path):
    db = Database(tmp_path)
    upgrade_db(db.engine)
    runs, tasks = SqlRunRepository(db), SqlTaskRepository(db)
    advance = AdvanceRun(runs, tasks, Staff(LEAD, TORI), Queue(), EventBus())
    nodes = [Node.of("a", 1, "a 일"), Node.of("b", 2, "b 일"), Node.of("c", 2, "c 일")]
    edges = [Edge.of("a", "b", "길면"), Edge.of("a", "c", otherwise=True)]
    r = WorkflowRun.start(Workflow.create(1, "갈림길", nodes, edges), {}, {1, 2})
    r.begin("a")
    r.node_done("a")
    runs.add(r)
    assert runs.get(r.id).states["a"] is NodeState.CHOOSING  # the app was picking when the server stopped
    assert advance.after_restart() == []
    got = runs.get(r.id)
    assert (got.states["a"], got.status) == (NodeState.PICK, RunStatus.WAITING)


def test_a_branch_step_that_ended_unheard_is_left_to_the_owner(tmp_path: Path):
    db = Database(tmp_path)
    upgrade_db(db.engine)
    runs, tasks = SqlRunRepository(db), SqlTaskRepository(db)
    advance = AdvanceRun(runs, tasks, Staff(LEAD, TORI), Queue(), EventBus())
    nodes = [Node.of("a", 1, "a 일"), Node.of("b", 2, "b 일"), Node.of("c", 2, "c 일")]
    edges = [Edge.of("a", "b", "길면"), Edge.of("a", "c", otherwise=True)]
    r = WorkflowRun.start(Workflow.create(1, "갈림길", nodes, edges), {}, {1, 2})
    r.begin("a")
    runs.add(r)
    t = tasks.add(Task.assign(1, 1, "a 일", TaskKind.WORKFLOW, run_id=r.id, node_id="a"))
    t.start()
    t.complete("a 했어요", None)  # done while the server was down: nobody announces the new pick
    tasks.save(t)
    assert advance.after_restart() == []
    got = runs.get(r.id)
    assert (got.states["a"], got.status) == (NodeState.PICK, RunStatus.WAITING)
