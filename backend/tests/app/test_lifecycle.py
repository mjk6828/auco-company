"""Cross-context reactions: closing offices, letting people go, restarting the server."""

from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import Settings

from ..conftest import wait_until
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


def test_restart_fails_interrupted_work_and_resumes_the_queue(data_dir, workdir):
    held = FakeRunner(hold=True)
    held.shutdown = _leave_running  # type: ignore[method-assign]  # as if the server died mid-task
    with TestClient(create_app(Settings(data_dir=data_dir), runner=held)) as c:
        o = c.post("/api/offices", json={"name": "팀", "workdir": str(workdir)}).json()
        e = c.post(f"/api/offices/{o['id']}/employees", json={"name": "토리", "role": "QA", "model": "haiku"}).json()
        running = c.post(f"/api/employees/{e['id']}/tasks", json={"prompt": "길게"}).json()
        waiting = c.post(f"/api/employees/{e['id']}/tasks", json={"prompt": "다음"}).json()
        wait_until(lambda: running["id"] in held.running(), "first task running")

    with TestClient(create_app(Settings(data_dir=data_dir), runner=FakeRunner())) as c:

        def status(task_id: int) -> str:
            return next(t for t in c.get(f"/api/employees/{e['id']}/tasks").json() if t["id"] == task_id)["status"]

        wait_until(lambda: status(running["id"]) == "failed", "interrupted task failed")
        wait_until(lambda: status(waiting["id"]) == "done", "queued task resumed and done")
        employee = next(x for x in c.get(f"/api/offices/{o['id']}/employees").json() if x["id"] == e["id"])
        assert employee["status"] != "working"


async def _leave_running() -> None:
    return None
