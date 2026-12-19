"""⏰ 예약: a workflow's weekday-and-time schedules; a tick runs the ones whose time came (missed ones are skipped)."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta

from app.shared.domain import utcnow
from app.work.domain.schedule import BUSY, MISSED
from app.work.infrastructure.scheduler import Ticker

from ..conftest import Api
from .test_workflow_flow import answer, detail, diamond, save, setup, wait_run

EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]


def tick(api: Api, now: datetime) -> None:
    portal = api.c.portal
    assert portal is not None
    portal.call(api.c.app.state.fire_schedules.tick, now)  # type: ignore[attr-defined]


def when(iso: str) -> datetime:
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def plan(api: Api, wf: dict, status: int = 201, **body) -> dict:  # type: ignore[no-untyped-def]
    body = {"days": EVERY_DAY, "at": "09:00", "inputs": {"주제": "날씨"}, **body}
    return api.call("POST", f"/api/workflows/{wf['id']}/schedules", status, json=body)


def schedules(api: Api, wf: dict) -> list[dict]:
    return api.call("GET", f"/api/workflows/{wf['id']}/schedules")


def runs(api: Api, office: dict) -> list[dict]:
    return api.call("GET", f"/api/offices/{office['id']}/runs")


def test_make_change_and_delete_a_schedule(api: Api):
    office, people = setup(api)
    wf = save(api, office, diamond(people))
    s = plan(api, wf, days=[4, 0], at="18:30")
    assert (s["days"], s["at"], s["label"], s["inputs"], s["enabled"]) == (
        [0, 4],
        "18:30",
        "월·금 18:30",
        {"주제": "날씨"},
        True,
    )
    assert when(s["next_at"]) > utcnow()
    assert plan(api, wf, 400, inputs={})["detail"].startswith("빈칸 '주제'의 값을 채워 주세요")
    assert plan(api, wf, 400, at="9:7")["detail"] == "시각은 00:00 ~ 23:55 사이로 적어 주세요."
    assert plan(api, wf, 400, days=[])["detail"] == "요일을 하나 이상 골라 주세요."
    for _ in range(4):
        plan(api, wf)
    assert plan(api, wf, 400)["detail"] == "예약은 워크플로우마다 5개까지 둘 수 있어요."
    assert len(api.call("GET", f"/api/offices/{office['id']}/schedules")) == 5
    body = {"days": [5, 6], "at": "07:00", "inputs": {"주제": "바다"}, "enabled": False, "version": s["version"]}
    off = api.call("PUT", f"/api/schedules/{s['id']}", json=body)
    assert (off["label"], off["enabled"], off["next_at"], off["inputs"]) == (
        "주말 07:00",
        False,
        None,
        {"주제": "바다"},
    )
    assert api.call("PUT", f"/api/schedules/{s['id']}", 409, json=body)["detail"].startswith("그사이 예약이 바뀌었어요")
    api.call("DELETE", f"/api/schedules/{s['id']}", 204)
    api.call("DELETE", f"/api/schedules/{s['id']}", 404)
    assert len(schedules(api, wf)) == 4
    api.call("DELETE", f"/api/workflows/{wf['id']}", 204)  # its schedules go with it
    assert api.call("GET", f"/api/offices/{office['id']}/schedules") == []


def test_its_time_runs_the_saved_picture_once(api: Api):
    api.runner.outcome = answer()
    office, people = setup(api)
    wf = save(api, office, diamond(people))
    s = plan(api, wf)
    slot = when(s["next_at"])
    tick(api, slot - timedelta(seconds=1))
    assert runs(api, office) == []
    tick(api, slot + timedelta(seconds=20))
    tick(api, slot + timedelta(seconds=50))  # the next tick: already moved on
    (r,) = runs(api, office)
    assert (r["schedule_id"], r["inputs"]) == (s["id"], {"주제": "날씨"})
    (got,) = schedules(api, wf)
    assert (got["last_run_id"], got["last_note"], when(got["last_at"])) == (r["id"], None, slot)
    assert when(got["next_at"]) == slot + timedelta(days=1)
    wait_run(api, r["id"], "done")
    assert detail(api, r["id"])["tasks"][0]["prompt"].startswith("날씨 조사")


def test_a_missed_time_is_only_noted(api: Api):
    office, people = setup(api)
    wf = save(api, office, diamond(people))
    s = plan(api, wf)
    slot = when(s["next_at"])
    tick(api, slot + timedelta(hours=5))  # the app was off at that time
    assert runs(api, office) == []
    (got,) = schedules(api, wf)
    assert (got["last_note"], got["last_run_id"]) == (MISSED, None)
    assert when(got["next_at"]) == slot + timedelta(days=1)


def test_an_unfinished_run_or_a_picture_that_cannot_run_is_skipped_with_the_reason(api: Api):
    api.runner.outcome = answer()
    api.runner.hold = True
    office, people = setup(api)
    wf = save(api, office, diamond(people))
    s = plan(api, wf)
    slot = when(s["next_at"])
    tick(api, slot)
    api.wait(lambda: len(api.runner.running()) == 1, "the first run works")
    tick(api, slot + timedelta(days=1))  # the next day: the first run hasn't finished
    assert len(runs(api, office)) == 1
    assert schedules(api, wf)[0]["last_note"] == BUSY
    api.call("POST", f"/api/runs/{runs(api, office)[0]['id']}/cancel")
    body = diamond(people)
    body["nodes"][1]["employee_id"] = None
    body["version"] = api.call("GET", f"/api/workflows/{wf['id']}")["version"]
    api.call("PUT", f"/api/workflows/{wf['id']}", json=body)
    tick(api, slot + timedelta(days=2))
    assert len(runs(api, office)) == 1
    assert schedules(api, wf)[0]["last_note"] == "직원이 정해지지 않은 노드가 있어요."


def test_a_turned_off_schedule_never_runs_and_closing_the_office_removes_schedules(api: Api):
    office, people = setup(api)
    wf = save(api, office, diamond(people))
    plan(api, wf, enabled=False)
    tick(api, utcnow() + timedelta(days=8))
    assert runs(api, office) == []
    api.call("DELETE", f"/api/offices/{office['id']}", 204)
    assert api.call("GET", f"/api/offices/{office['id']}/schedules") == []


def test_the_ticker_keeps_ticking_through_errors():
    seen: list[datetime] = []

    async def tick_(now: datetime) -> None:
        seen.append(now)
        if len(seen) == 1:
            raise RuntimeError("boom")

    async def go() -> None:
        t = Ticker(tick_, utcnow, 0.01)
        t.start()
        await asyncio.sleep(0.05)
        await t.stop()
        off = Ticker(tick_, utcnow, 0)
        off.start()
        assert off._task is None  # 0: never ticks

    asyncio.run(go())
    assert len(seen) >= 2


def test_a_schedule_deleted_while_it_starts_its_run_is_not_announced_again(api: Api):
    from app.work.domain.events import ScheduleSaved

    office, people = setup(api)
    wf = save(api, office, diamond(people))
    s = plan(api, wf)
    fire = api.c.app.state.fire_schedules  # type: ignore[attr-defined]
    start, said = fire.start, []

    async def start_then_delete(*a, **kw):  # type: ignore[no-untyped-def]
        run = await start(*a, **kw)
        fire.schedules.delete(s["id"])  # the owner deletes it while the run starts
        return run

    async def heard(ev: ScheduleSaved) -> None:
        said.append(ev.schedule.id)

    fire.start = start_then_delete
    fire.bus.subscribe(ScheduleSaved, heard)
    tick(api, when(s["next_at"]))
    assert len(runs(api, office)) == 1 and said == []
