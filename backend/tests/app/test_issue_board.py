"""📌 the issue board and 👑 the team lead, through the whole app."""

from __future__ import annotations

from ..conftest import Api


def post(api: Api, office_id: int, title: str = "비밀번호 찾기", **kw) -> dict:  # type: ignore[no-untyped-def]
    return api.call("POST", f"/api/offices/{office_id}/issues", 201, json={"title": title, **kw})


def test_post_list_and_read_an_issue(api: Api):
    office = api.office()
    issue = post(api, office["id"], body="로그인 페이지에", priority="high")
    assert issue["status"] == "open" and issue["priority"] == "high" and issue["meetings"] == 0
    assert [i["id"] for i in api.call("GET", f"/api/offices/{office['id']}/issues")] == [issue["id"]]
    detail = api.call("GET", f"/api/issues/{issue['id']}")
    assert detail["issue"]["title"] == "비밀번호 찾기" and detail["minutes"] == [] and detail["tasks"] == []


def test_bad_input_is_refused_in_korean(api: Api):
    office = api.office()
    assert "제목" in api.call("POST", f"/api/offices/{office['id']}/issues", 400, json={"title": " "})["detail"]
    api.call("POST", f"/api/offices/{office['id']}/issues", 400, json={"title": "a", "priority": "urgent"})
    api.call("GET", "/api/issues/999", 404)


def test_edit_while_open_then_closed_is_final(api: Api):
    office = api.office()
    issue = post(api, office["id"])
    edited = api.call("PATCH", f"/api/issues/{issue['id']}", json={"title": "비번 찾기", "priority": "low"})
    assert (edited["title"], edited["priority"], edited["body"]) == ("비번 찾기", "low", "")
    assert api.call("POST", f"/api/issues/{issue['id']}/close")["status"] == "closed"
    api.call("POST", f"/api/issues/{issue['id']}/close", 409)
    api.call("PATCH", f"/api/issues/{issue['id']}", 409, json={"title": "또"})


def test_boards_are_per_office_and_go_with_the_office(api: Api):
    a, b = api.office("A"), api.office("B")
    post(api, a["id"], "A의 일")
    post(api, b["id"], "B의 일")
    assert [i["title"] for i in api.call("GET", f"/api/offices/{a['id']}/issues")] == ["A의 일"]
    api.call("DELETE", f"/api/offices/{a['id']}", 204)
    assert api.call("GET", f"/api/offices/{a['id']}/issues") == []
    assert len(api.call("GET", f"/api/offices/{b['id']}/issues")) == 1


def test_one_lead_per_office(api: Api):
    a, b = api.office("A"), api.office("B")
    hana, tori = api.hire(a["id"], "하나"), api.hire(a["id"], "토리")
    other = api.hire(b["id"], "모모")
    assert not hana["is_lead"]
    assert api.call("POST", f"/api/employees/{hana['id']}/lead", json={"lead": True})["is_lead"]
    api.call("POST", f"/api/employees/{other['id']}/lead", json={"lead": True})  # another office: no effect here
    api.call("POST", f"/api/employees/{tori['id']}/lead", json={})  # default: appoint
    leads = {e["name"]: e["is_lead"] for e in api.call("GET", f"/api/offices/{a['id']}/employees")}
    assert leads == {"하나": False, "토리": True}
    assert api.employee(b["id"], other["id"])["is_lead"]
    assert not api.call("POST", f"/api/employees/{tori['id']}/lead", json={"lead": False})["is_lead"]
    api.call("POST", "/api/employees/999/lead", 404, json={"lead": True})


def test_live_messages_for_the_board_and_the_lead(api: Api):
    office = api.office()
    emp = api.hire(office["id"])
    with api.c.websocket_connect("/ws") as ws:
        post(api, office["id"])
        api.call("POST", f"/api/employees/{emp['id']}/lead", json={"lead": True})
        seen = [ws.receive_json() for _ in range(2)]
    assert seen[0]["type"] == "issue" and seen[0]["issue"]["title"] == "비밀번호 찾기"
    assert seen[1]["type"] == "employee" and seen[1]["employee"]["is_lead"]


def test_closing_an_issue_cancels_its_waiting_and_running_tasks(api: Api):
    """Meeting turns and planned tasks come later; any task tagged with the issue must stop with it."""
    from app.work.domain.task import Task

    api.runner.hold = True
    office = api.office()
    emp = api.hire(office["id"])
    issue = post(api, office["id"])
    app = api.c.app
    portal = api.c.portal
    assert portal is not None

    # tag two tasks with the issue straight through the app's own repository and queue (no route makes them yet)
    state = app.state  # type: ignore[attr-defined]
    ids = []
    for prompt in ("회의 차례", "다음 차례"):
        task = state.task_repo.add(Task.assign(office["id"], emp["id"], prompt, issue_id=issue["id"]))
        portal.call(lambda t=task: state.queue.submit(emp["id"], t.id))
        ids.append(task.id)
    api.wait_running(ids[0])
    api.call("POST", f"/api/issues/{issue['id']}/close")
    api.wait_status(emp["id"], ids[0], "cancelled")
    api.wait_status(emp["id"], ids[1], "cancelled")
    assert [t["status"] for t in api.call("GET", f"/api/issues/{issue['id']}")["tasks"]] == ["cancelled", "cancelled"]
