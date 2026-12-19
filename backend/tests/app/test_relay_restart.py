"""After a restart (no browser yet): a relay whose step was cut off stops; one whose step is queued goes on."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path

from app.migrate import upgrade_db
from app.shared.events import EventBus
from app.shared.infrastructure.db import Database
from app.work.application.relays import RESTARTED, AdvanceRelay
from app.work.domain.relay import Relay, RelayStatus, RelayStep
from app.work.domain.task import Task, TaskKind
from app.work.infrastructure.relays import SqlRelayRepository
from app.work.infrastructure.repository import SqlTaskRepository

from .test_issue_after_leaving import LEAD, Queue, Staff

TORI = replace(LEAD, id=2, name="토리", is_lead=False)


def test_after_restart(tmp_path: Path):
    db = Database(tmp_path)
    upgrade_db(db.engine)
    relays, tasks = SqlRelayRepository(db), SqlTaskRepository(db)
    advance = AdvanceRelay(relays, tasks, Staff(LEAD, TORI), Queue(), EventBus())

    def relay_with_step(state: str) -> Relay:
        r = relays.add(Relay.start(1, "", [RelayStep.of(1, "a"), RelayStep.of(2, "b")], False, {1, 2}))
        t = tasks.add(Task.assign(1, 1, "a", TaskKind.RELAY, relay_id=r.id, relay_step=0))
        if state != "queued":
            t.start()
            t.fail("서버가 재시작되어 중단되었어요.")  # what RecoverWork did to the running one
            tasks.save(t)
        return r

    cut, queued = relay_with_step("cut"), relay_with_step("queued")
    done = relay_with_step("queued")
    finished = tasks.list_by_relay(done.id)[0]
    finished.start()
    finished.complete("1단계 했어요", None)  # saved DONE, then the server stopped before the relay heard of it
    tasks.save(finished)
    empty = relays.add(Relay.start(1, "", [RelayStep.of(1, "a"), RelayStep.of(2, "b")], False, {1, 2}))
    started = advance.after_restart()
    got = relays.get(cut.id)
    assert (got.status, got.failure) == (
        RelayStatus.FAILED,
        "1단계 업무가 실패했어요. (서버가 재시작되어 중단되었어요.)",
    )
    assert relays.get(queued.id).status is RelayStatus.RUNNING
    assert (relays.get(done.id).status, relays.get(done.id).at) == (RelayStatus.RUNNING, 1)
    assert [(t.relay_id, t.relay_step, t.employee_id) for t in started] == [(done.id, 1, 2)]
    assert "1단계 했어요" in started[0].prompt
    assert (relays.get(empty.id).status, relays.get(empty.id).failure) == (RelayStatus.FAILED, RESTARTED)
