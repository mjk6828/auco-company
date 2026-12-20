import pytest

from app.migrate import upgrade_db
from app.shared.infrastructure.db import Database
from app.work.domain.task import Task, TaskKind
from app.work.domain.workflow import Edge, FieldHint, Node, Workflow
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


def test_schedule_round_trip_due_list_and_version_check(db):
    from datetime import UTC, datetime, timedelta
    from zoneinfo import ZoneInfo

    from app.work.domain.schedule import Schedule
    from app.work.infrastructure.workflows import ScheduleRow, SqlScheduleRepository

    repo = SqlScheduleRepository(db)
    now = datetime(2026, 12, 21, 0, tzinfo=UTC)
    tz = ZoneInfo("Asia/Seoul")
    s = repo.add(Schedule.create(1, 7, [0, 2], "09:00", {"주제": "날씨"}, ["주제"], True, now, tz))
    off = repo.add(Schedule.create(1, 8, [1], "10:00", {}, [], False, now, tz))
    repo.add(Schedule.create(2, 9, [6], "10:00", {}, [], True, now, tz))  # comes round later
    got = repo.get(s.id)
    assert (got.days, got.at, got.inputs, got.next_at, got.enabled) == (
        frozenset({0, 2}),
        "09:00",
        {"주제": "날씨"},
        s.next_at,
        True,
    )
    assert [x.id for x in repo.list_by_office(1)] == [s.id, off.id]
    assert [x.id for x in repo.list_by_workflow(7)] == [s.id]
    assert repo.list_due(s.next_at - timedelta(seconds=1)) == []
    assert [x.id for x in repo.list_due(s.next_at)] == [s.id]  # the turned-off one is never due
    first, second = repo.get(s.id), repo.get(s.id)
    first.came_round(s.next_at, tz)
    assert repo.save(first, expect=1)
    second.came_round(s.next_at, tz)
    assert not repo.save(second, expect=1)  # a second tick can't fire it again
    with db.session() as x:
        x.add(ScheduleRow(office_id=1, workflow_id=7, at="09:00", days="[9]"))
        x.add(ScheduleRow(office_id=1, workflow_id=7, at="9am", days="[1]"))
        x.add(ScheduleRow(office_id=1, workflow_id=7, at="09:00", days="[true]"))
        x.commit()
    assert len(repo.list_by_workflow(7)) == 1  # an unreadable row is skipped
    repo.delete_by_workflow(7)
    assert repo.list_by_workflow(7) == []
    repo.delete(off.id)
    repo.delete_by_office(2)
    assert repo.list_by_office(1) == [] and repo.list_by_office(2) == []


def test_unfinished_runs_of_a_workflow(db):
    runs = SqlRunRepository(db)
    wf = SqlWorkflowRepository(db).add(make())
    picture = Workflow.create(1, "t", [Node.of("a", 1, "일")], [])
    picture.id = wf.id
    run = runs.add(WorkflowRun.start(picture, {}, {1}, schedule_id=3))
    assert runs.get(run.id).schedule_id == 3
    assert runs.unfinished(wf.id) and not runs.unfinished(wf.id + 1)
    run.cancel()
    runs.save(run)
    assert not runs.unfinished(wf.id)


def test_odd_recipe_looks_and_ratings_are_left_out_not_the_whole_row(db):
    wfs, runs = SqlWorkflowRepository(db), SqlRunRepository(db)
    nodes = good_run_nodes(start(db))
    with db.session() as s:
        s.add(WorkflowRow(office_id=2, title="칸 깨짐", nodes=nodes, fields='{"주제": "글자", "길이": {"hint": null}}'))
        s.add(WorkflowRow(office_id=2, title="칸 JSON 아님", nodes=nodes, fields="not json"))
        s.add(
            WorkflowRunRow(office_id=2, title="새 평가", nodes=nodes, states='{"a": "done", "b": "done"}', rating="wow")
        )
        s.commit()
    odd, broken = wfs.list_by_office(2)
    assert odd.fields == {"길이": FieldHint("", "")} and broken.fields == {}
    [run] = runs.list_by_office(2, 20)
    assert run.rating is None


def test_paths_rounds_choices_and_result_format_round_trip(db):
    repo, runs = SqlWorkflowRepository(db), SqlRunRepository(db)
    nodes = [Node.of("a", 1, "쓰기"), Node.of("b", 1, "검토"), Node.of("c", 1, "마무리")]
    edges = [Edge("a", "b"), Edge.of("b", "a", "고칠 점이 있으면", again=True), Edge.of("b", "c", otherwise=True)]
    wf = Workflow.create(1, "검토", nodes, edges)
    wf.present(result_format="youtube")
    got = repo.get(repo.add(wf).id)
    assert got.edges == tuple(edges) and got.result_format == "youtube"
    run = WorkflowRun.start(got, {}, {1})
    for i in "ab":
        run.begin(i)
        run.node_done(i)
    run.choose("b", run.edge("b", "a"), "app", "다시 해요")
    back = runs.get(runs.add(run).id)
    assert back.rounds == {"b>a": 1} and back.choices == run.choices and back.states == run.states
    assert back.feedback_from("a") == "b"
    with db.session() as s:  # an old or hand-edited row: still opens, without the unreadable parts
        row = s.get(WorkflowRunRow, back.id)
        row.rounds, row.choices, row.states = "nope", '[1, {"x": 2}]', '{"a": "passed", "b": "pick", "c": "pending"}'
        s.add(row)
        s.commit()
    odd = runs.get(back.id)
    assert (odd.rounds, odd.choices, odd.states["b"]) == ({}, [], NodeState.PICK)
