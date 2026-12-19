import pytest

from app.migrate import upgrade_db
from app.shared.infrastructure.db import Database
from app.work.domain.relay import Relay, RelayStatus, RelayStep
from app.work.domain.task import Task, TaskKind
from app.work.infrastructure.relays import RelayRow, SqlRelayRepository
from app.work.infrastructure.repository import SqlTaskRepository


@pytest.fixture
def db(tmp_path):
    db = Database(tmp_path)
    upgrade_db(db.engine)
    return db


def make(office: int = 1) -> Relay:
    return Relay.start(office, "점검", [RelayStep.of(1, "보기"), RelayStep.of(2, "고치기")], True, {1, 2})


def test_round_trip(db):
    repo = SqlRelayRepository(db)
    r = repo.add(make())
    got = repo.get(r.id)
    assert (got.title, got.steps, got.confirm_each, got.status, got.at) == (
        "점검",
        (RelayStep(1, "보기"), RelayStep(2, "고치기")),
        True,
        RelayStatus.RUNNING,
        0,
    )
    got.step_done()
    got.hand_off()
    assert repo.save(got)
    assert (repo.get(r.id).status, repo.get(r.id).at) == (RelayStatus.RUNNING, 1)


def test_save_with_expectations_refuses_a_relay_moved_in_between(db):
    repo = SqlRelayRepository(db)
    r = repo.add(make())
    stale = repo.get(r.id)
    fresh = repo.get(r.id)
    fresh.cancel()
    assert repo.save(fresh, expect=RelayStatus.RUNNING)
    stale.step_done()
    assert not repo.save(stale, expect=RelayStatus.RUNNING)
    assert repo.get(r.id).status is RelayStatus.CANCELLED
    other = repo.add(make())
    moved = repo.get(other.id)
    moved.step_failed("x")
    assert not repo.save(moved, expect=RelayStatus.RUNNING, at=1)
    assert repo.save(moved, expect=RelayStatus.RUNNING, at=0)


def test_lists_newest_first_by_office_and_by_status(db):
    repo = SqlRelayRepository(db)
    a, b, c = repo.add(make()), repo.add(make()), repo.add(make(office=2))
    b.cancel()
    repo.save(b)
    assert [x.id for x in repo.list_by_office(1, 20)] == [b.id, a.id]
    assert [x.id for x in repo.list_by_office(1, 1)] == [b.id]
    assert {x.id for x in repo.list_by_status(RelayStatus.RUNNING, RelayStatus.WAITING)} == {a.id, c.id}
    repo.delete_by_office(1)
    assert repo.list_by_office(1, 20) == [] and repo.get(c.id) is not None


def test_an_unreadable_row_is_skipped(db):
    repo = SqlRelayRepository(db)
    good = repo.add(make())
    with db.session() as s:
        s.add(RelayRow(office_id=1, title="깨짐", steps="not json"))
        s.add(RelayRow(office_id=1, title="범위 밖", steps='[{"employee_id": 1, "prompt": "a"}]', at=3))
        s.commit()
    assert [x.id for x in repo.list_by_office(1, 20)] == [good.id]
    assert repo.get(good.id + 1) is None


def test_relay_work_stays_when_its_employee_leaves_and_goes_with_the_office(db):
    tasks = SqlTaskRepository(db)
    own = tasks.add(Task.assign(1, 1, "내 일"))
    step = tasks.add(Task.assign(1, 1, "보기", TaskKind.RELAY, relay_id=5, relay_step=0))
    assert (tasks.get(step.id).relay_id, tasks.get(step.id).relay_step) == (5, 0)
    tasks.delete_by_employee(1)
    assert tasks.get(own.id) is None and [t.id for t in tasks.list_by_relay(5)] == [step.id]
    tasks.delete_relay_work(1)
    assert tasks.list_by_relay(5) == []
