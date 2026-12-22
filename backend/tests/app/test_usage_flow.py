"""💰 사용량: every claude process leaves one record — tasks (with their office, employee, recipe), ✨ drafts and
🔀 path picks — also when it was stopped; closing the office takes its records away."""

from __future__ import annotations

import asyncio
import contextlib
from datetime import UTC, datetime, timedelta
from pathlib import Path

from app.migrate import upgrade_db
from app.shared.infrastructure.db import Database
from app.work.application.ask_once import AskOnce
from app.work.application.usage import RecordUsage
from app.work.domain.ports import AgentEnd, AgentOutcome, AgentRequest
from app.work.domain.usage import LimitWindow, SubscriptionLimits, UsageKind, UsageNumbers, UsageRecord, UsageTag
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


# ---------- reading: /api/usage ----------


def put(data_dir: Path, at: datetime, kind: UsageKind = UsageKind.ORDER, cost: float = 0.01, **tag: int) -> None:
    SqlUsageLog(Database(data_dir)).add(
        UsageRecord(UsageTag(kind, **tag), UsageNumbers(input_tokens=100, output_tokens=10, cost_usd=cost), at=at)
    )


def test_a_summary_counts_local_days_and_names_what_it_counts(api: Api, data_dir: Path):
    o, other = api.office("팀"), api.office("옆 팀")
    e = api.hire(o["id"], "토리")
    now = datetime.now(UTC)
    put(data_dir, now, office_id=o["id"], employee_id=e["id"], task_id=1)
    put(
        data_dir,
        now - timedelta(days=1),
        UsageKind.RECIPE,
        office_id=o["id"],
        employee_id=999,
        run_id=5,
        workflow_id=77,
    )
    put(data_dir, now - timedelta(days=10), office_id=o["id"])  # before the 7 days
    put(data_dir, now, office_id=other["id"], cost=1.0)  # another office
    put(data_dir, now, UsageKind.DRAFT, cost=0.5)  # outside any office (a role card draft)

    got = api.call("GET", "/api/usage", params={"office_id": o["id"], "days": 7})
    assert len(got["days"]) == 7 and got["days"][-1]["totals"]["count"] == 1
    assert got["total"]["count"] == 2 and round(got["total"]["cost_usd"], 6) == 0.02
    assert got["total"]["tokens"] == 220 and got["offices"] == []
    assert {(r["label"], r["totals"]["count"]) for r in got["employees"]} == {("토리", 1), ("(나간 직원)", 1)}
    assert [r["label"] for r in got["recipes"]] == ["(지운 레시피)"]
    assert {r["key"] for r in got["kinds"]} == {"order", "recipe"}
    assert got["days"][-2]["by_kind"] == {"recipe": 0.01}

    every = api.call("GET", "/api/usage", params={"days": 1})
    assert [(r["label"], round(r["totals"]["cost_usd"], 2)) for r in every["offices"]] == [
        ("옆 팀", 1.0),
        ("사무실 밖(직무·꾸러미 초안)", 0.5),
        ("팀", 0.01),
    ]


def test_days_follow_the_browsers_time_zone(api: Api, data_dir: Path):
    o = api.office()
    seoul = 9 * 60
    local_now = datetime.now(UTC) + timedelta(minutes=seoul)
    midnight = datetime(local_now.year, local_now.month, local_now.day, tzinfo=UTC) - timedelta(minutes=seoul)
    put(data_dir, midnight + timedelta(minutes=1), office_id=o["id"])  # today in Seoul
    put(data_dir, midnight - timedelta(minutes=1), office_id=o["id"])  # yesterday in Seoul
    got = api.call("GET", "/api/usage", params={"office_id": o["id"], "days": 2, "tz": seoul})
    assert [d["totals"]["count"] for d in got["days"]] == [1, 1]
    assert got["days"][-1]["date"] == local_now.date().isoformat()


def test_bad_ranges_are_refused(api: Api):
    for days in (0, 91):
        assert "기간" in api.call("GET", "/api/usage", 400, params={"days": days})["detail"]
    assert "시간대" in api.call("GET", "/api/usage", 400, params={"tz": 2000})["detail"]


def test_the_top_list_puts_a_whole_run_together(api: Api, data_dir: Path):
    o = api.office()
    e = api.hire(o["id"], "토리")
    t = api.order(e["id"], "README 정리\n자세히는 이렇게")
    api.wait_status(e["id"], t["id"], "done")
    now = datetime.now(UTC)
    for kind in (UsageKind.RECIPE, UsageKind.PATH, UsageKind.REPORT):
        put(data_dir, now, kind, cost=0.1, office_id=o["id"], run_id=9, workflow_id=4)
    top = api.call("GET", "/api/usage", params={"office_id": o["id"], "days": 1})["top"]
    assert [(x["kind"], x["label"], x["detail"], x["totals"]["count"]) for x in top] == [
        ("recipe", "📋 (지운 레시피)", "실행 #9", 3),
        ("order", "📝 지시 · 토리", "README 정리", 1),
    ]


def test_the_daily_alert_is_app_wide(api: Api, data_dir: Path):
    assert api.call("GET", "/api/usage/alert") == {"daily_usd": None, "today_cost_usd": 0.0, "over": False}
    assert api.call("PUT", "/api/usage/alert", json={"daily_usd": 2})["over"] is False
    put(data_dir, datetime.now(UTC), cost=2.5, office_id=1)
    assert api.call("GET", "/api/usage/alert") == {"daily_usd": 2.0, "today_cost_usd": 2.5, "over": True}
    assert api.call("GET", "/api/usage", params={"office_id": 5})["alert"]["over"] is True  # any office's screen
    for bad in (0, -1, 5000):
        assert "알림 금액" in api.call("PUT", "/api/usage/alert", 400, json={"daily_usd": bad})["detail"]
    api.call("PUT", "/api/usage/alert", 422, json={"daily_usd": True})  # not $1
    api.call("PUT", "/api/usage/alert", 400, params={"tz": 9999}, json={"daily_usd": 9})  # nothing written
    assert api.call("PUT", "/api/usage/alert", json={"daily_usd": 1.239})["daily_usd"] == 1.24
    assert api.call("PUT", "/api/usage/alert", json={"daily_usd": None})["daily_usd"] is None


def test_a_run_and_its_recipe_show_what_they_used(api: Api, runner: FakeRunner, data_dir: Path):
    office, people = setup(api, 2)
    t, h = people
    wf = save(
        api,
        office,
        {
            "title": "둘",
            "nodes": [node("a", t, "쓰기"), node("b", h, "보기")],
            "edges": [{"source": "a", "target": "b"}],
        },
    )
    runner.outcome = with_usage(lambda r: AgentOutcome(AgentEnd.DONE, result="했어요", session_id="s"))
    assert api.call("GET", f"/api/offices/{office['id']}/recipe-usage") == []  # never run
    runs = []
    for _ in range(2):
        r = run(api, wf)
        wait_run(api, r["id"], "done")
        runs.append(r["id"])
    api.wait(lambda: len(records(data_dir)) == 4, "two steps per run")
    got = api.call("GET", f"/api/runs/{runs[0]}/usage")
    assert got["totals"]["count"] == 2 and got["by_kind"] == {"recipe": 2}
    assert round(got["totals"]["cost_usd"], 6) == 0.004 and got["totals"]["tokens"] == 60
    (avg,) = api.call("GET", f"/api/offices/{office['id']}/recipe-usage")
    assert (avg["workflow_id"], avg["runs"], avg["avg_cost_usd"], avg["avg_tokens"]) == (wf["id"], 2, 0.004, 60)
