"""💰 사용량: every claude process leaves one record — tasks (with their office, employee, recipe), ✨ drafts and
🔀 path picks — also when it was stopped; closing the office takes its records away."""

from __future__ import annotations

import asyncio
import contextlib
from datetime import UTC, datetime
from pathlib import Path

from app.migrate import upgrade_db
from app.shared.infrastructure.db import Database
from app.work.application.ask_once import AskOnce
from app.work.application.usage import RecordUsage
from app.work.domain.ports import AgentEnd, AgentOutcome, AgentRequest
from app.work.domain.usage import LimitWindow, SubscriptionLimits, UsageKind, UsageNumbers, UsageTag
from app.work.infrastructure.usage import SqlUsageLog

from ..conftest import Api
from ..fakes import FakeRunner
from .test_workflow_draft_flow import drawing, good
from .test_workflow_flow import node, run, save, setup, wait_run
from .test_workflow_paths_flow import answers, pick

USED = UsageNumbers(model="claude-haiku-5-5", input_tokens=10, output_tokens=20, cost_usd=0.002, turns=1)


def records(data_dir: Path) -> list:  # type: ignore[type-arg]
    return SqlUsageLog(Database(data_dir)).all()


def fresh_log(data_dir: Path) -> SqlUsageLog:
    db = Database(data_dir)
    upgrade_db(db.engine)
    return SqlUsageLog(db)


def with_usage(inner):  # type: ignore[no-untyped-def]
    def run_(r: AgentRequest) -> AgentOutcome:
        o = inner(r)
        return AgentOutcome(o.end, result=o.result, cost_usd=0.002, session_id=o.session_id, error=o.error, usage=USED)

    return run_


def test_a_task_is_counted_under_its_office_employee_and_kind(api: Api, runner: FakeRunner, data_dir: Path):
    o = api.office()
    e = api.hire(o["id"])
    t = api.order(e["id"], "README 정리")
    api.wait_status(e["id"], t["id"], "done")
    api.wait(lambda: len(records(data_dir)) == 1, "a usage record")
    (rec,) = records(data_dir)
    assert rec.tag == UsageTag(UsageKind.ORDER, office_id=o["id"], employee_id=e["id"], task_id=t["id"])
    assert rec.numbers == UsageNumbers(cost_usd=0.01)  # the fake runner only knows the cost


def test_recipe_steps_and_path_picks_carry_the_run_and_recipe(api: Api, runner: FakeRunner, data_dir: Path):
    office, people = setup(api, 3)
    t, h, m = people
    wf = save(
        api,
        office,
        {
            "title": "갈래",
            "nodes": [node("a", t, "길이 재기"), node("b", h, "짧은 글"), node("c", m, "긴 글")],
            "edges": [
                {"source": "a", "target": "b", "when": "짧으면"},
                {"source": "a", "target": "c", "otherwise": True},
            ],
        },
    )
    runner.outcome = with_usage(answers([pick(1, "짧아요")]))
    r = run(api, wf)
    wait_run(api, r["id"], "done")
    api.wait(lambda: len(records(data_dir)) == 3, "two steps and a path pick")
    got = [(x.tag.kind, x.tag.office_id, x.tag.run_id, x.tag.workflow_id, x.tag.employee_id) for x in records(data_dir)]
    assert sorted(got, key=lambda g: g[0].value) == sorted(
        [
            (UsageKind.RECIPE, office["id"], r["id"], wf["id"], t["id"]),
            (UsageKind.PATH, office["id"], r["id"], wf["id"], None),
            (UsageKind.RECIPE, office["id"], r["id"], wf["id"], h["id"]),
        ],
        key=lambda g: g[0].value,
    )
    assert all(x.numbers == USED for x in records(data_dir))


def test_a_draft_counts_for_its_office_and_closing_the_office_drops_its_records(
    api: Api, runner: FakeRunner, data_dir: Path
):
    office, people = setup(api, 2)
    drawing(runner, good(people))
    runner.outcome = with_usage(runner.outcome)
    api.call("POST", f"/api/offices/{office['id']}/workflows/draft", json={"goal": "소개 글 쓰고 검토"})
    (rec,) = records(data_dir)
    assert rec.tag == UsageTag(UsageKind.DRAFT, office_id=office["id"])
    for p in people:
        api.call("DELETE", f"/api/employees/{p['id']}", 204)
    api.call("DELETE", f"/api/offices/{office['id']}", 204)
    assert records(data_dir) == []


class _StopsWithUsage(FakeRunner):
    """Holds every run; a cancelled run reports what it used so far, like the real CLI."""

    async def run(self, request, on_output, on_session):  # type: ignore[no-untyped-def]
        outcome = await super().run(request, on_output, on_session)
        if outcome.end is AgentEnd.CANCELLED:
            return AgentOutcome(AgentEnd.CANCELLED, usage=UsageNumbers(input_tokens=5, exact=False))
        return outcome


def test_a_too_slow_ask_is_stopped_and_still_counted(tmp_path: Path):
    runner = _StopsWithUsage(hold=True)
    log = fresh_log(tmp_path)
    ask = AskOnce(runner, "haiku", timeout_s=0.05, kind=UsageKind.PATH, record_usage=RecordUsage(log))

    async def go() -> str:
        try:
            await ask("s", "p", "{}")
        except Exception as e:  # noqa: BLE001
            return str(e)
        return ""

    assert "너무 오래" in asyncio.run(go())
    assert runner.running() == []  # claude was stopped
    (rec,) = log.all()
    assert rec.tag == UsageTag(UsageKind.PATH) and rec.numbers == UsageNumbers(input_tokens=5, exact=False)


def test_recording_keeps_the_newest_limits_skips_nothing_used_and_never_breaks(tmp_path: Path):
    class Broken:
        def add(self, record):  # type: ignore[no-untyped-def]
            raise RuntimeError("disk full")

        def delete_by_office(self, office_id: int) -> None: ...

    rec = RecordUsage(Broken())
    old = SubscriptionLimits((LimitWindow("five_hour", 0.1, None),), seen_at=datetime(2026, 1, 1, tzinfo=UTC))
    rec(UsageTag(UsageKind.ORDER), AgentOutcome(AgentEnd.DONE, usage=USED, limits=old))  # the error is swallowed
    assert rec.limits == old
    log = fresh_log(tmp_path)
    rec2 = RecordUsage(log)
    rec2(UsageTag(UsageKind.ORDER), AgentOutcome(AgentEnd.CRASHED, error="x"))  # nothing known: no record
    rec2(UsageTag(UsageKind.ORDER), AgentOutcome(AgentEnd.CANCELLED, usage=UsageNumbers(exact=False)))
    assert log.all() == []


def test_a_draft_the_caller_gave_up_on_is_stopped_and_still_counted(tmp_path: Path):
    runner = _StopsWithUsage(hold=True)
    log = fresh_log(tmp_path)
    ask = AskOnce(runner, "haiku", timeout_s=30, record_usage=RecordUsage(log))

    async def go() -> str:
        job = asyncio.create_task(ask("s", "p", "{}", tag=UsageTag(UsageKind.DRAFT, office_id=3)))
        for _ in range(500):  # until the fake claude runs
            if runner.running():
                break
            await asyncio.sleep(0.01)  # noqa: ASYNC110
        workdir = runner.requests[-1].workdir
        job.cancel()  # the browser left
        with contextlib.suppress(asyncio.CancelledError):
            await job
        return workdir

    workdir = asyncio.run(go())
    assert not Path(workdir).exists()
    assert runner.running() == []
    (rec,) = log.all()
    assert rec.tag == UsageTag(UsageKind.DRAFT, office_id=3) and rec.numbers.exact is False
