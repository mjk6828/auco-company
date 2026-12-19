import pytest

from app.migrate import upgrade_db
from app.shared.infrastructure.db import Database
from app.work.domain.task import Task, TaskKind
from app.work.domain.workflow import Edge, Node, Workflow
from app.work.domain.workflow_run import NodeState, RunStatus, WorkflowRun
from app.work.infrastructure.repository import SqlTaskRepository
from app.work.infrastructure.workflows import (
    SqlRunRepository,
    SqlWorkflowRepository,
    WorkflowRow,
    WorkflowRunRow,
)


@pytest.fixture
def db(tmp_path):
    db = Database(tmp_path)
    upgrade_db(db.engine)
    return db


def make(office: int = 1) -> Workflow:
    return Workflow.create(
        office,
        "보고서",
        [Node.of("a", 1, "{주제} 조사", x=10, y=20), Node.of("b", None, "정리", confirm=True)],
        [Edge("a", "b")],
    )


def test_workflow_round_trip_and_version_check(db):
    repo = SqlWorkflowRepository(db)
    wf = repo.add(make())
    got = repo.get(wf.id)
    assert (got.title, got.nodes, got.edges, got.version) == (wf.title, wf.nodes, wf.edges, 1)
    stale, fresh = repo.get(wf.id), repo.get(wf.id)
    fresh.edit("새 이름", fresh.nodes, ())
    assert repo.save(fresh, expect=1)
    stale.edit("옛 그림", stale.nodes, stale.edges)
    assert not repo.save(stale, expect=1)
    assert repo.get(wf.id).title == "새 이름"


def test_workflows_list_by_office_and_go(db):
    repo = SqlWorkflowRepository(db)
    a, b, c = repo.add(make()), repo.add(make()), repo.add(make(office=2))
    assert [x.id for x in repo.list_by_office(1)] == [a.id, b.id]
    repo.delete(a.id)
    assert [x.id for x in repo.list_by_office(1)] == [b.id]
    repo.delete_by_office(1)
    assert repo.list_by_office(1) == [] and repo.get(c.id) is not None


def start(db, office: int = 1) -> WorkflowRun:
    wf = make(office)
    wf.edit(wf.title, [wf.nodes[0], Node.of("b", 2, "정리", confirm=True)], wf.edges)
    SqlWorkflowRepository(db).add(wf)
    return SqlRunRepository(db).add(WorkflowRun.start(wf, {"주제": "고양이"}, {1, 2}))


def test_run_round_trip_and_conditional_save(db):
    repo = SqlRunRepository(db)
    run = start(db)
    got = repo.get(run.id)
    assert (got.nodes[0].prompt, got.inputs, got.states, got.status) == (
        "고양이 조사",
        {"주제": "고양이"},
        {"a": NodeState.PENDING, "b": NodeState.PENDING},
        RunStatus.RUNNING,
    )
    stale, fresh = repo.get(run.id), repo.get(run.id)
    v = fresh.version
    fresh.begin("a")
    assert repo.save(fresh, expect=v)
    stale.cancel()
    assert not repo.save(stale, expect=v)
    assert repo.get(run.id).states["a"] is NodeState.RUNNING


def test_runs_list_newest_first_by_status_and_lose_a_deleted_workflow(db):
    repo = SqlRunRepository(db)
    a, b, c = start(db), start(db), start(db, office=2)
    b.cancel()
    repo.save(b)
    assert [x.id for x in repo.list_by_office(1, 20)] == [b.id, a.id]
    assert [x.id for x in repo.list_by_office(1, 1)] == [b.id]
    assert {x.id for x in repo.list_by_status(RunStatus.RUNNING, RunStatus.WAITING)} == {a.id, c.id}
    repo.forget_workflow(a.workflow_id)
    assert repo.get(a.id).workflow_id is None and repo.get(c.id).workflow_id is not None
    repo.delete_by_office(1)
    assert repo.list_by_office(1, 20) == [] and repo.get(c.id) is not None


def test_unreadable_rows_are_skipped(db):
    wfs, runs = SqlWorkflowRepository(db), SqlRunRepository(db)
    good = wfs.add(make())
    good_run = start(db)
    with db.session() as s:
        s.add(WorkflowRow(office_id=1, title="깨짐", nodes="not json"))
        s.add(WorkflowRow(office_id=1, title="없는 노드", nodes="[]", edges='[{"source": "a", "target": "b"}]'))
        s.add(WorkflowRunRow(office_id=1, title="상태 없음", nodes=good_run_nodes(good_run), states="{}"))
        s.commit()
    assert [x.id for x in wfs.list_by_office(1)] == [good.id, good_run.workflow_id]
    assert [x.id for x in runs.list_by_office(1, 20)] == [good_run.id]


def good_run_nodes(run: WorkflowRun) -> str:
    from app.work.infrastructure.workflows import _nodes_json

    return _nodes_json(run.nodes)


def test_run_work_stays_when_its_employee_leaves_and_goes_with_the_office(db):
    tasks = SqlTaskRepository(db)
    run = start(db)
    mine = tasks.add(Task.assign(1, 1, "내 일"))
    node = tasks.add(Task.assign(1, 1, "노드 일", TaskKind.WORKFLOW, run_id=run.id, node_id="a"))
    assert [(t.run_id, t.node_id) for t in tasks.list_by_run(run.id)] == [(run.id, "a")]
    tasks.delete_by_employee(1)
    assert tasks.get(mine.id) is None and tasks.get(node.id) is not None
    tasks.delete_run_work(1)
    assert tasks.get(node.id) is None


def test_a_save_without_expectation_still_writes_and_a_missing_row_is_false(db):
    repo = SqlRunRepository(db)
    run = start(db)
    run.begin("a")
    assert repo.save(run)
    assert repo.get(run.id).version == run.version
    run.id = 999
    assert not repo.save(run)
