"""Approval requests through the whole app: a running agent asks, the owner answers over HTTP."""

from __future__ import annotations

from concurrent.futures import Future
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.settings import Settings
from app.work.domain.approval import CANCELLED_MESSAGE, DENIED_MESSAGE, MAX_PER_TASK, REPEAT_MESSAGE, TOO_MANY_MESSAGE

from ..conftest import NO_CLAUDE, Api
from ..fakes import FakeRunner


def ask(api: Api, task_id: int, command: str = "npm test", tool: str = "Bash") -> Future:
    """What the /mcp endpoint will do: call RequestApproval on the app's loop. Returns the pending answer."""
    request = api.c.app.state.request_approval  # type: ignore[attr-defined]
    portal = api.c.portal
    assert portal is not None
    return portal.start_task_soon(request, task_id, tool, {"command": command})


def running(api: Api) -> tuple[dict, dict, dict]:
    api.runner.hold = True
    office = api.office()
    emp = api.hire(office["id"])
    task = api.order(emp["id"])
    api.wait_running(task["id"])
    return office, emp, task


def pending(api: Api, office_id: int) -> list[dict[str, Any]]:
    return api.call("GET", f"/api/offices/{office_id}/approvals")


def wait_pending(api: Api, office_id: int, n: int = 1) -> list[dict[str, Any]]:
    api.wait(lambda: len(pending(api, office_id)) == n, f"{n} pending approvals")
    return pending(api, office_id)


def test_owner_allows_and_the_agent_hears_yes(api: Api):
    office, emp, task = running(api)
    answer = ask(api, task["id"])
    [a] = wait_pending(api, office["id"])
    assert a["summary"] == "Bash: npm test" and a["can_remember"] and a["employee_id"] == emp["id"]
    assert a["plain"].startswith("컴퓨터에서 명령을 실행하려고 해요")
    assert not answer.done()

    decided = api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True})
    assert decided["status"] == "approved"
    verdict = answer.result(timeout=5)
    assert verdict.allow
    assert pending(api, office["id"]) == []
    assert any("승인 요청" in s for s in api.logs(task["id"])) and "✅ 허용됨" in api.logs(task["id"])
    api.call("POST", f"/api/approvals/{a['id']}/decision", 409, json={"allow": False})  # only once


def test_owner_denies(api: Api):
    office, _, task = running(api)
    answer = ask(api, task["id"])
    [a] = wait_pending(api, office["id"])
    api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": False})
    verdict = answer.result(timeout=5)
    assert not verdict.allow and verdict.message == DENIED_MESSAGE
    assert "🚫 거절됨" in api.logs(task["id"])


def test_remember_adds_the_rule_to_the_employee_and_the_next_run(api: Api):
    office, emp, task = running(api)
    answer = ask(api, task["id"], "npm test")
    [a] = wait_pending(api, office["id"])
    api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True, "remember": True})
    assert answer.result(timeout=5).allow
    assert api.employee(office["id"], emp["id"])["allowed_tools"] == ["Bash(npm test)"]

    api.runner.hold = False
    api.release(task["id"])
    api.wait_status(emp["id"], task["id"], "done")
    second = api.order(emp["id"])
    api.wait_status(emp["id"], second["id"], "done")
    assert api.runner.requests[-1].allowed_tools == ("Bash(npm test)",)


def test_a_rule_saved_mid_run_is_honoured_by_the_claude_already_running(api: Api):
    """--allowedTools is fixed when claude starts: a rule saved during the run is applied when it asks again."""
    office, emp, task = running(api)
    first = ask(api, task["id"], "npm test")
    [a] = wait_pending(api, office["id"])
    api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True, "remember": True})
    assert first.result(timeout=5).allow

    for _ in range(2):  # asked again by the same run: no new request, one diary line
        assert ask(api, task["id"], "npm test").result(timeout=5).allow
    assert pending(api, office["id"]) == []
    assert sum("항상 허용 목록에 있어 바로 허용" in s for s in api.logs(task["id"])) == 1
    other = ask(api, task["id"], "npm run build")  # only that exact command
    wait_pending(api, office["id"])
    assert not other.done()

    api.call("PATCH", f"/api/employees/{emp['id']}", json={"allowed_tools": []})  # removed: asks again
    again = ask(api, task["id"], "npm test")
    wait_pending(api, office["id"], 2)
    assert not again.done()


def test_remember_also_answers_the_same_employees_other_requests_for_that_rule(api: Api):
    office, emp, task = running(api)
    mate = api.hire(office["id"], "하나")
    mate_task = api.order(mate["id"])
    api.wait_running(mate_task["id"])
    one = ask(api, task["id"], "쿠션 키보드", tool="WebSearch")
    two = ask(api, task["id"], "쿠션 키보드 가격", tool="WebSearch")  # same rule, another question
    mates = ask(api, mate_task["id"], "쿠션 키보드", tool="WebSearch")  # another employee: not theirs to decide
    build = ask(api, task["id"], "npm run build")  # another rule
    asked = wait_pending(api, office["id"], 4)
    first = next(p for p in asked if p["task_id"] == task["id"] and p["rule"] == "WebSearch")

    api.call("POST", f"/api/approvals/{first['id']}/decision", json={"allow": True, "remember": True})
    assert one.result(timeout=5).allow and two.result(timeout=5).allow
    left = pending(api, office["id"])
    expected = {(mate["id"], "WebSearch"), (emp["id"], "Bash(npm run build)")}
    assert {(p["employee_id"], p["rule"]) for p in left} == expected
    assert not mates.done() and not build.done()
    assert sum("항상 허용: WebSearch" in s for s in api.logs(task["id"])) == 2


def test_remember_is_refused_for_risky_commands_and_nothing_changes(api: Api):
    office, emp, task = running(api)
    answer = ask(api, task["id"], "rm -rf build")
    [a] = wait_pending(api, office["id"])
    assert not a["can_remember"]
    api.call("POST", f"/api/approvals/{a['id']}/decision", 400, json={"allow": True, "remember": True})
    assert len(pending(api, office["id"])) == 1 and not answer.done()  # still waiting for a real answer
    api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True})
    assert answer.result(timeout=5).allow
    assert api.employee(office["id"], emp["id"])["allowed_tools"] == []


def test_full_allow_list_allows_once_and_says_why_it_is_not_remembered(api: Api):
    """Refusing it (409) looked like "already decided" to the screen: the card went, the employee kept waiting."""
    from app.staff.domain.employee import MAX_ALLOWED_TOOLS

    office, emp, task = running(api)
    rules = [f"Bash(echo {i})" for i in range(MAX_ALLOWED_TOOLS)]
    api.call("PATCH", f"/api/employees/{emp['id']}", json={"allowed_tools": rules})
    answer = ask(api, task["id"], "npm test")
    [a] = wait_pending(api, office["id"])
    decided = api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True, "remember": True})
    assert (
        decided["status"] == "approved" and "기억하지 못했어요" in decided["note"] and "지워 주세요" in decided["note"]
    )
    assert answer.result(timeout=5).allow
    assert pending(api, office["id"]) == []
    assert api.employee(office["id"], emp["id"])["allowed_tools"] == rules


def test_more_than_fifty_sites_are_remembered(api: Api):
    office, emp, task = running(api)
    rules = [f"WebFetch(domain:site{i}.com)" for i in range(50)]
    api.call("PATCH", f"/api/employees/{emp['id']}", json={"allowed_tools": rules})
    answer = ask(api, task["id"], "npm test")
    [a] = wait_pending(api, office["id"])
    decided = api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True, "remember": True})
    assert decided["note"] == "" and answer.result(timeout=5).allow
    assert api.employee(office["id"], emp["id"])["allowed_tools"] == [*rules, "Bash(npm test)"]


def test_owner_can_remove_allowed_tools(api: Api):
    office = api.office()
    emp = api.hire(office["id"])
    api.call("PATCH", f"/api/employees/{emp['id']}", json={"allowed_tools": ["Bash(a)", "Bash(b)"]})
    api.call("PATCH", f"/api/employees/{emp['id']}", json={"allowed_tools": ["Bash(b)"]})
    assert api.employee(office["id"], emp["id"])["allowed_tools"] == ["Bash(b)"]
    api.call("PATCH", f"/api/employees/{emp['id']}", 400, json={"allowed_tools": [""]})


def test_cancelling_the_task_closes_its_request(api: Api):
    office, emp, task = running(api)
    answer = ask(api, task["id"])
    [a] = wait_pending(api, office["id"])
    api.call("POST", f"/api/tasks/{task['id']}/cancel")
    verdict = answer.result(timeout=5)
    assert not verdict.allow and verdict.message == CANCELLED_MESSAGE
    assert pending(api, office["id"]) == []
    api.call("POST", f"/api/approvals/{a['id']}/decision", 409, json={"allow": True})


def test_asking_for_a_task_that_is_not_running_is_refused(api: Api):
    api.runner.hold = False
    office = api.office()
    emp = api.hire(office["id"])
    task = api.order(emp["id"])
    api.wait_status(emp["id"], task["id"], "done")
    verdict = ask(api, task["id"]).result(timeout=5)
    assert not verdict.allow and verdict.message == CANCELLED_MESSAGE
    assert not ask(api, 9999).result(timeout=5).allow
    assert pending(api, office["id"]) == []


def test_unknown_approval_is_404(api: Api):
    api.call("POST", "/api/approvals/9999/decision", 404, json={"allow": True})


def test_a_retry_of_something_just_denied_is_refused_without_asking(api: Api):
    office, _, task = running(api)
    first = ask(api, task["id"], "python3 x.py")
    [a] = wait_pending(api, office["id"])
    api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": False})
    first.result(timeout=5)
    again = ask(api, task["id"], "python3 x.py").result(timeout=5)
    assert not again.allow and again.message == REPEAT_MESSAGE
    assert pending(api, office["id"]) == []
    other = ask(api, task["id"], "python3 y.py")  # a different command is asked normally
    wait_pending(api, office["id"])
    assert not other.done()


def test_too_many_requests_in_one_task_are_refused(api: Api):
    office, _, task = running(api)
    for i in range(MAX_PER_TASK):
        answer = ask(api, task["id"], f"echo {i}")
        [a] = wait_pending(api, office["id"])
        api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True})
        answer.result(timeout=5)
    verdict = ask(api, task["id"], "echo last").result(timeout=5)
    assert not verdict.allow and verdict.message == TOO_MANY_MESSAGE


def test_firing_the_employee_removes_their_requests(api: Api):
    office, emp, task = running(api)
    answer = ask(api, task["id"])
    wait_pending(api, office["id"])
    api.call("POST", f"/api/tasks/{task['id']}/cancel")
    answer.result(timeout=5)
    api.wait(lambda: api.employee(office["id"], emp["id"])["status"] != "working", "employee idle")
    api.call("DELETE", f"/api/employees/{emp['id']}", 204)
    assert pending(api, office["id"]) == []


def test_unanswered_request_expires(tmp_path: Path, workdir: Path):
    runner = FakeRunner(hold=True)
    app = __import__("app.main", fromlist=["create_app"]).create_app(
        Settings(data_dir=tmp_path / "d", claude_bin=NO_CLAUDE, approval_wait_s=0.3), runner=runner
    )
    with TestClient(app) as client:
        api = Api(client, runner, workdir)
        office, _, task = running(api)
        verdict = ask(api, task["id"]).result(timeout=5)
        assert not verdict.allow and "응답하지 않아" in verdict.message
        assert pending(api, office["id"]) == []
        assert "⏰ 응답이 없어 거절됐어요" in api.logs(task["id"])


def test_shutdown_releases_a_waiting_request(tmp_path: Path, workdir: Path):
    from ..conftest import make_app

    runner = FakeRunner(hold=True)
    with TestClient(make_app(tmp_path / "d", runner)) as client:
        api = Api(client, runner, workdir)
        office, _, task = running(api)
        answer = ask(api, task["id"])
        wait_pending(api, office["id"])
    verdict = answer.result(timeout=5)  # the app closed it instead of hanging on it
    assert not verdict.allow


def test_restart_expires_requests_left_pending(tmp_path: Path, workdir: Path):
    """A crash leaves a pending row behind (no clean shutdown): the next start expires it."""
    from datetime import timedelta

    from app.shared.infrastructure.db import Database
    from app.work.domain.approval import ApprovalRequest
    from app.work.infrastructure.approvals import SqlApprovalRepository

    from ..conftest import make_app

    data = tmp_path / "d"
    with TestClient(make_app(data, FakeRunner())) as client:
        office_id = Api(client, FakeRunner(), workdir).office()["id"]
    db = Database(data)
    repo = SqlApprovalRepository(db)
    left = repo.add(
        ApprovalRequest.ask(
            task_id=1, employee_id=1, office_id=office_id, tool="Bash", tool_input={"command": "x"}, wait=timedelta(1)
        )
    )
    db.dispose()
    with TestClient(make_app(data, FakeRunner())) as client:
        api = Api(client, FakeRunner(), workdir)
        assert pending(api, office_id) == []
        a = SqlApprovalRepository(Database(data)).get(left.id)  # type: ignore[arg-type]
        assert a is not None and a.status.value == "expired"


def test_live_message_on_ask_and_decide(api: Api):
    office, _, task = running(api)
    with api.c.websocket_connect("/ws") as ws:
        answer = ask(api, task["id"])
        seen: list[dict] = []
        while not any(m.get("type") == "approval" for m in seen):
            seen.append(ws.receive_json())
        msg = next(m for m in seen if m["type"] == "approval")
        assert msg["approval"]["status"] == "pending" and msg["approval"]["office_id"] == office["id"]
        api.call("POST", f"/api/approvals/{msg['approval']['id']}/decision", json={"allow": True})
        while True:
            m = ws.receive_json()
            if m.get("type") == "approval":
                assert m["approval"]["status"] == "approved"
                break
        answer.result(timeout=5)


def test_repeated_auto_refusals_write_one_diary_line(api: Api):
    office, _, task = running(api)
    first = ask(api, task["id"], "python3 x.py")
    [a] = wait_pending(api, office["id"])
    api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": False})
    first.result(timeout=5)
    for _ in range(3):
        assert ask(api, task["id"], "python3 x.py").result(timeout=5).message == REPEAT_MESSAGE
    assert sum("방금 거절된 요청" in s for s in api.logs(task["id"])) == 1


def test_agent_going_away_closes_its_request(api: Api):
    office, _, task = running(api)
    answer = ask(api, task["id"])
    [a] = wait_pending(api, office["id"])
    answer.cancel()  # like the CLI being killed mid-question: the waiting call is cancelled
    api.wait(lambda: pending(api, office["id"]) == [], "request closed")
    api.wait(lambda: "🙅 승인 요청이 닫혔어요" in api.logs(task["id"]), "diary line")
    api.call("POST", f"/api/approvals/{a['id']}/decision", 409, json={"allow": True})


def test_remember_failing_after_the_decision_still_answers_the_agent(api: Api, monkeypatch):
    from app.shared.domain import Conflict
    from app.staff.application.use_cases import AllowTool

    async def full(self, employee_id, rule):  # type: ignore[no-untyped-def]
        raise Conflict("가득 찼어요")

    monkeypatch.setattr(AllowTool, "__call__", full)
    office, emp, task = running(api)
    answer = ask(api, task["id"], "npm test")
    [a] = wait_pending(api, office["id"])
    decided = api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True, "remember": True})
    assert decided["status"] == "approved" and "가득 찼어요" in decided["note"]
    assert answer.result(timeout=5).allow  # not left hanging until the expiry
    assert "✅ 허용됨 (항상 허용은 저장하지 못했어요)" in api.logs(task["id"])
    assert pending(api, office["id"]) == []


def test_asking_again_while_still_waiting_joins_the_same_request(api: Api):
    """claude drops an unanswered call and asks again: the owner still sees one request, and one answer reaches both."""
    office, _, task = running(api)
    dropped = ask(api, task["id"], "npm test")
    [a] = wait_pending(api, office["id"])
    again = ask(api, task["id"], "npm test")
    other = ask(api, task["id"], "npm run build")  # a different question is still its own request
    wait_pending(api, office["id"], 2)
    assert sum(p["id"] == a["id"] for p in pending(api, office["id"])) == 1
    assert sum("🙋 승인 요청: Bash: npm test" in s for s in api.logs(task["id"])) == 1

    api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True})
    assert again.result(timeout=5).allow and dropped.result(timeout=5).allow
    assert not other.done()


def test_a_joined_request_still_expires_on_its_first_deadline(tmp_path: Path, workdir: Path):
    runner = FakeRunner(hold=True)
    app = __import__("app.main", fromlist=["create_app"]).create_app(
        Settings(data_dir=tmp_path / "d", claude_bin=NO_CLAUDE, approval_wait_s=1.0), runner=runner
    )
    with TestClient(app) as client:
        api = Api(client, runner, workdir)
        office, _, task = running(api)
        first = ask(api, task["id"])
        wait_pending(api, office["id"])
        again = ask(api, task["id"])
        verdict = again.result(timeout=5)
        assert not verdict.allow and "응답하지 않아" in verdict.message
        assert not first.result(timeout=5).allow
        assert sum("⏰ 응답이 없어 거절됐어요" in s for s in api.logs(task["id"])) == 1


def test_the_dropped_call_going_away_late_leaves_the_request_to_its_retry(api: Api):
    office, _, task = running(api)
    waiter = api.c.app.state.request_approval.waiter  # type: ignore[attr-defined]
    dropped = ask(api, task["id"])
    [a] = wait_pending(api, office["id"])
    again = ask(api, task["id"])
    try:
        api.wait(lambda: waiter._waiting.get(a["id"]) == 2, "both calls waiting")
        dropped.cancel()  # its HTTP call is torn down only now
        api.wait(lambda: waiter._waiting.get(a["id"], 0) < 2, "first call gone")
        assert [p["id"] for p in pending(api, office["id"])] == [a["id"]]  # still there for the owner

        api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True})
        assert again.result(timeout=5).allow
        assert "🙅 승인 요청이 닫혔어요" not in api.logs(task["id"])
    finally:
        again.cancel()  # never leave the retry waiting out the full expiry
