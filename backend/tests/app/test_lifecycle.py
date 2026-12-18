"""Cross-context reactions: closing offices, letting people go, restarting the server."""

from fastapi.testclient import TestClient

from ..conftest import make_app, wait_until
from ..fakes import FakeRunner


def test_working_employee_cannot_be_let_go_nor_office_closed(api, runner):
    runner.hold = True
    o = api.office()
    e = api.hire(o["id"])
    t = api.order(e["id"])
    api.wait_running(t["id"])
    api.call("DELETE", f"/api/employees/{e['id']}", 409)
    api.call("DELETE", f"/api/offices/{o['id']}", 409)
    api.release(t["id"])
    api.wait_status(e["id"], t["id"], "done")


def test_closing_an_office_removes_its_staff_and_their_work(api):
    o = api.office()
    other = api.office("다른 팀")
    e = api.hire(o["id"])
    keep = api.hire(other["id"])
    t = api.order(e["id"])
    api.wait_status(e["id"], t["id"], "done")

    api.call("DELETE", f"/api/offices/{o['id']}", 204)
    api.call("GET", f"/api/offices/{o['id']}", 404)
    assert api.call("GET", f"/api/employees/{e['id']}/tasks") == []
    assert [x["id"] for x in api.call("GET", f"/api/offices/{other['id']}/employees")] == [keep["id"]]


def test_letting_go_frees_the_desk(api):
    o = api.office()
    first = api.hire(o["id"], "가")
    api.call("DELETE", f"/api/employees/{first['id']}", 204)
    assert api.hire(o["id"], "나")["desk"] == first["desk"]


def test_desks_run_out(api):
    o = api.office()
    for i in range(8):
        api.hire(o["id"], f"직원{i}")
    api.call("POST", f"/api/offices/{o['id']}/employees", 409, json={"name": "아홉", "role": "QA", "model": "haiku"})


def _hire_and_order(c: TestClient, workdir, prompts: list[str]) -> tuple[dict, dict, list[dict]]:
    o = c.post("/api/offices", json={"name": "팀", "workdir": str(workdir)}).json()
    e = c.post(f"/api/offices/{o['id']}/employees", json={"name": "토리", "role": "QA", "model": "haiku"}).json()
    return o, e, [c.post(f"/api/employees/{e['id']}/tasks", json={"prompt": p}).json() for p in prompts]


def _stop_mid_task(data_dir, workdir, prompts: list[str]) -> tuple[dict, dict, list[dict]]:
    """Run the first order and stop the server while it is still running (the rest stay queued)."""
    held = FakeRunner(hold=True)
    held.shutdown = _leave_running  # type: ignore[method-assign]  # as if the server died mid-task
    with TestClient(make_app(data_dir, held)) as c:
        o, e, tasks = _hire_and_order(c, workdir, prompts)
        wait_until(lambda: tasks[0]["id"] in held.running(), "first task running")
    return o, e, tasks


def _status(c: TestClient, employee_id: int, task_id: int) -> str:
    return next(t for t in c.get(f"/api/employees/{employee_id}/tasks").json() if t["id"] == task_id)["status"]


def _employee_status(c: TestClient, office_id: int, employee_id: int) -> str:
    return next(x for x in c.get(f"/api/offices/{office_id}/employees").json() if x["id"] == employee_id)["status"]


def test_restart_fails_interrupted_work_and_resets_the_employee(data_dir, workdir):
    o, e, (running,) = _stop_mid_task(data_dir, workdir, ["길게"])
    with TestClient(make_app(data_dir, FakeRunner())) as c:
        assert _status(c, e["id"], running["id"]) == "failed"  # recovery runs before the app serves
        assert _employee_status(c, o["id"], e["id"]) == "idle"  # nothing queued: only the staff reset does this


def test_restart_resumes_the_queue_in_order(data_dir, workdir):
    o, e, (running, *waiting) = _stop_mid_task(data_dir, workdir, ["길게", "둘째", "셋째"])
    fresh = FakeRunner()
    with TestClient(make_app(data_dir, fresh)) as c:
        for t in waiting:
            wait_until(lambda t=t: _status(c, e["id"], t["id"]) == "done", f"queued task {t['id']} done")
        assert [r.task_id for r in fresh.requests] == [t["id"] for t in waiting]
        wait_until(lambda: _employee_status(c, o["id"], e["id"]) == "idle", "employee idle")


async def _leave_running() -> None:
    return None
