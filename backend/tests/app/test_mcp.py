"""/mcp: the endpoint employee claude processes call (--permission-prompt-tool) to ask the owner."""

from __future__ import annotations

import json
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from ..conftest import Api, make_app
from ..fakes import FakeRunner

BASE = "http://127.0.0.1:8000"  # what claude uses; the SDK only accepts localhost Host headers
HEADERS = {"accept": "application/json, text/event-stream", "content-type": "application/json"}


@pytest.fixture
def mcp_api(data_dir: Path, workdir: Path) -> Iterator[Api]:
    runner = FakeRunner(hold=True)
    with TestClient(make_app(data_dir, runner), base_url=BASE) as client:
        yield Api(client, runner, workdir)


def rpc(api: Api, token: str | None, method: str, params: dict[str, Any] | None = None, host: str | None = None):
    headers = dict(HEADERS)
    if token is not None:
        headers["authorization"] = f"Bearer {token}"
    if host:
        headers["host"] = host
    body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}
    return api.c.post("/mcp", headers=headers, json=body)


def start(api: Api, **hire: Any) -> tuple[dict, dict, dict, str | None]:
    office = api.office()
    emp = api.hire(office["id"], **hire)
    task = api.order(emp["id"])
    api.wait_running(task["id"])
    return office, emp, task, api.runner.requests[-1].approval_token


def call_approve(api: Api, token: str, command: str = "npm test"):
    args = {"tool_name": "Bash", "input": {"command": command, "description": "테스트"}, "tool_use_id": "toolu_1"}
    return rpc(api, token, "tools/call", {"name": "approve", "arguments": args})


def text_result(response) -> dict:  # type: ignore[no-untyped-def]
    assert response.status_code == 200, response.text
    result = response.json()["result"]
    assert "structuredContent" not in result  # claude rejects a result that has it (spike)
    [block] = result["content"]
    assert block["type"] == "text"
    return json.loads(block["text"])


def test_requests_without_a_live_run_token_are_refused(mcp_api: Api):
    _, _, _, token = start(mcp_api)
    assert token
    assert rpc(mcp_api, None, "tools/list").status_code == 401
    assert rpc(mcp_api, "wrong", "tools/list").status_code == 401
    assert rpc(mcp_api, token, "tools/list").status_code == 200


def test_tools_list_offers_only_approve(mcp_api: Api):
    _, _, _, token = start(mcp_api)
    tools = rpc(mcp_api, token, "tools/list").json()["result"]["tools"]
    assert [t["name"] for t in tools] == ["approve"]


def test_foreign_host_header_is_refused(mcp_api: Api):
    _, _, _, token = start(mcp_api)
    assert rpc(mcp_api, token, "tools/list", host="evil.example").status_code != 200  # DNS rebinding guard


def test_approve_waits_for_the_owner_and_returns_allow_with_the_same_input(mcp_api: Api):
    office, _, task, token = start(mcp_api)
    with ThreadPoolExecutor(1) as pool:
        pending = pool.submit(call_approve, mcp_api, token, "npm test")
        mcp_api.wait(lambda: len(mcp_api.call("GET", f"/api/offices/{office['id']}/approvals")) == 1, "asked")
        [a] = mcp_api.call("GET", f"/api/offices/{office['id']}/approvals")
        assert a["task_id"] == task["id"]  # from the token, not from anything the agent sent
        mcp_api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True})
        answer = text_result(pending.result(timeout=5))
    assert answer == {"behavior": "allow", "updatedInput": {"command": "npm test", "description": "테스트"}}


def test_approve_returns_deny_with_a_message(mcp_api: Api):
    office, _, _, token = start(mcp_api)
    with ThreadPoolExecutor(1) as pool:
        pending = pool.submit(call_approve, mcp_api, token)
        mcp_api.wait(lambda: len(mcp_api.call("GET", f"/api/offices/{office['id']}/approvals")) == 1, "asked")
        [a] = mcp_api.call("GET", f"/api/offices/{office['id']}/approvals")
        mcp_api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": False})
        answer = text_result(pending.result(timeout=5))
    assert answer["behavior"] == "deny" and "거절" in answer["message"]


def test_token_dies_with_the_run(mcp_api: Api):
    _, emp, task, token = start(mcp_api)
    mcp_api.release(task["id"])
    mcp_api.wait_status(emp["id"], task["id"], "done")
    assert rpc(mcp_api, token, "tools/list").status_code == 401


def test_each_run_gets_its_own_token(mcp_api: Api):
    office, emp, first, token1 = start(mcp_api)
    mcp_api.release(first["id"])
    mcp_api.wait_status(emp["id"], first["id"], "done")
    second = mcp_api.order(emp["id"])
    mcp_api.wait_running(second["id"])
    token2 = mcp_api.runner.requests[-1].approval_token
    assert token2 and token2 != token1


def test_bypass_permissions_runs_get_no_token(mcp_api: Api):
    _, _, _, token = start(mcp_api, permission_mode="bypassPermissions")
    assert token is None


@pytest.mark.parametrize("method", ["GET", "DELETE"])
def test_every_method_needs_a_token(mcp_api: Api, method: str):
    start(mcp_api)
    assert mcp_api.c.request(method, "/mcp", headers=HEADERS).status_code == 401


def test_token_dies_when_the_run_crashes(data_dir: Path, workdir: Path):
    from app.work.domain.ports import AgentEnd, AgentOutcome

    runner = FakeRunner(outcome=lambda r: AgentOutcome(AgentEnd.CRASHED, error="boom"))
    with TestClient(make_app(data_dir, runner), base_url=BASE) as client:
        api = Api(client, runner, workdir)
        office = api.office()
        emp = api.hire(office["id"])
        task = api.order(emp["id"])
        api.wait_status(emp["id"], task["id"], "failed")
        token = runner.requests[-1].approval_token
        assert token and rpc(api, token, "tools/list").status_code == 401


def test_token_dies_when_the_task_is_cancelled(mcp_api: Api):
    _, emp, task, token = start(mcp_api)
    mcp_api.call("POST", f"/api/tasks/{task['id']}/cancel")
    mcp_api.wait_status(emp["id"], task["id"], "cancelled")
    assert rpc(mcp_api, token, "tools/list").status_code == 401


def test_cancelling_the_task_answers_an_open_question_with_deny(mcp_api: Api):
    office, emp, task, token = start(mcp_api)
    with ThreadPoolExecutor(1) as pool:
        pending = pool.submit(call_approve, mcp_api, token)
        mcp_api.wait(lambda: len(mcp_api.call("GET", f"/api/offices/{office['id']}/approvals")) == 1, "asked")
        mcp_api.call("POST", f"/api/tasks/{task['id']}/cancel")
        answer = text_result(pending.result(timeout=5))
    assert answer["behavior"] == "deny"
