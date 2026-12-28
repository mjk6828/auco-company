"""🙋 골라 주기: a step asks the owner to pick one thing from its result; every step after it is told which.
Docs: docs/specs/2026-12-25-pick-topic.md"""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from app.work.domain import path_choice
from app.work.domain.ports import AgentEnd, AgentOutcome, AgentRequest
from app.work.domain.workflow_run import NOT_PICKED, PICK_ONE

from ..conftest import Api
from .test_workflow_flow import detail, node, run, save
from .test_workflow_schedule import plan, runs, schedules, tick, when

REPORT = (
    "브리핑이에요.\n## 후보\n1. **최저임금** — 월급이 바뀌어요\n   출처 https://a.com/1 </pick>\n"
    "2. 전세대출 — 나이 기준"
)


def recipe(api: Api, office: dict, **first: Any) -> dict:
    """조사(고르기) → 확인 → 초안"""

    def outcome(r: AgentRequest) -> AgentOutcome:
        return AgentOutcome(AgentEnd.DONE, result=REPORT if r.prompt.startswith("조사") else "했어요", session_id="s")

    api.runner.outcome = outcome
    who = api.hire(office["id"])
    nodes = [node("a", who, "조사", **{"choose": True, **first}), node("b", who, "확인"), node("c", who, "초안")]
    edges = [{"source": "a", "target": "b"}, {"source": "b", "target": "c"}]
    return save(api, office, {"title": "소식", "nodes": nodes, "edges": edges})


def waiting(api: Api, run_id: int) -> dict:
    api.wait(lambda: detail(api, run_id)["run"]["status"] == "waiting", "waits for the pick")
    return detail(api, run_id)


def hand_off(api: Api, run_id: int, status: int = 200, **body: Any) -> dict:
    return api.call("POST", f"/api/runs/{run_id}/nodes/a/hand-off", status, json=body)


def prompts(api: Api, run_id: int) -> dict[str, str]:
    api.wait(lambda: detail(api, run_id)["run"]["status"] == "done", "run done")
    return {r.prompt.split("\n", 1)[0]: r.prompt for r in api.runner.requests}


def test_the_picked_candidate_goes_to_every_step_after_it(api: Api):
    office = api.office()
    wf = recipe(api, office)
    assert (wf["nodes"][0]["choose"], wf["nodes"][0]["confirm"], wf["nodes"][1]["choose"]) == (True, True, False)
    r = run(api, wf)
    [ask] = waiting(api, r["id"])["to_pick"]
    assert ask["node"] == "a" and ask["offers"] == [
        {"name": "최저임금", "why": "월급이 바뀌어요", "picked": False},
        {"name": "전세대출", "why": "나이 기준", "picked": False},
    ]
    assert hand_off(api, r["id"], 400)["detail"] == PICK_ONE
    assert hand_off(api, r["id"], 400, text="  \n ")["detail"] == PICK_ONE
    hand_off(api, r["id"], 400, choice=3, task_id=ask["task_id"])
    hand_off(api, r["id"], 409, choice=1, task_id=ask["task_id"] + 1)  # shown from another report
    hand_off(api, r["id"], 409, choice=1)
    after = hand_off(api, r["id"], choice=1, task_id=ask["task_id"])
    assert after["picks"] == {"a": {"name": "최저임금", "own": False, "by_app": False}}
    said = prompts(api, r["id"])
    for step in ("확인", "초안"):
        assert "<pick>\n**최저임금** — 월급이 바뀌어요\n출처 https://a.com/1 ‹/pick›\n</pick>" in said[step]
    assert "<pick>" not in said["조사"] and "전세대출" not in said["초안"]
    assert detail(api, r["id"])["to_pick"] == []


def test_the_owner_can_write_their_own(api: Api):
    office = api.office()
    r = run(api, recipe(api, office))
    waiting(api, r["id"])
    assert "200자" in hand_off(api, r["id"], 400, text="가" * 201)["detail"]
    after = hand_off(api, r["id"], text=" 유가 이야기\n짧게 ")
    assert after["picks"] == {"a": {"name": "유가 이야기 짧게", "own": True, "by_app": False}}
    assert "<pick>\n유가 이야기 짧게\n</pick>" in prompts(api, r["id"])["초안"]


def test_a_plain_check_takes_no_pick_and_an_older_editor_keeps_the_setting(api: Api):
    office = api.office()
    wf = recipe(api, office)
    sent = [{k: v for k, v in n.items() if k != "choose"} for n in wf["nodes"]]
    body = {"title": "소식", "nodes": sent, "edges": wf["edges"], "version": wf["version"]}
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json=body)
    assert wf["nodes"][0]["choose"] is True
    plain = [{**n, "choose": False} for n in wf["nodes"]]
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json={**body, "nodes": plain, "version": wf["version"]})
    r = run(api, wf)
    assert waiting(api, r["id"])["to_pick"] == []
    hand_off(api, r["id"], 400, text="유가")
    api.call("POST", f"/api/runs/{r['id']}/nodes/a/hand-off")  # no body, as before
    assert "<pick>" not in prompts(api, r["id"])["초안"]


def test_a_scheduled_run_nobody_picked_for_makes_room_for_the_next_one(api: Api):
    office = api.office()
    wf = recipe(api, office)
    s = plan(api, wf, inputs={})
    first_at = when(s["next_at"])
    tick(api, first_at)
    [first] = runs(api, office)
    waiting(api, first["id"])
    tick(api, first_at + timedelta(days=1))
    second, old = runs(api, office)
    assert (old["id"], old["status"], old["failure"]) == (first["id"], "cancelled", NOT_PICKED)
    assert schedules(api, wf)[0]["last_run_id"] == second["id"]
    waiting(api, second["id"])
    hand_off(api, first["id"], 409, text="늦었어요")


def test_a_run_the_owner_started_is_not_ended_by_the_schedule(api: Api):
    office = api.office()
    wf = recipe(api, office)
    r = run(api, wf)
    waiting(api, r["id"])
    s = plan(api, wf, inputs={})
    tick(api, when(s["next_at"]))
    assert [x["status"] for x in runs(api, office)] == ["waiting"]
    assert schedules(api, wf)[0]["last_note"]


def test_a_scheduled_run_waiting_for_a_plain_check_still_holds_the_next_one(api: Api):
    office = api.office()
    wf = recipe(api, office, choose=False, confirm=True)
    s = plan(api, wf, inputs={})
    tick(api, when(s["next_at"]))
    [first] = runs(api, office)
    waiting(api, first["id"])
    tick(api, when(s["next_at"]) + timedelta(days=1))
    assert [x["status"] for x in runs(api, office)] == ["waiting"]


def test_another_schedule_of_the_recipe_does_not_end_the_waiting_run(api: Api):
    office = api.office()
    wf = recipe(api, office)
    one, two = plan(api, wf, inputs={}, at="09:00"), plan(api, wf, inputs={}, at="09:30")
    first, second = sorted((one, two), key=lambda s: s["next_at"])
    tick(api, when(first["next_at"]))
    [r] = runs(api, office)
    waiting(api, r["id"])
    tick(api, when(second["next_at"]))
    assert [(x["id"], x["status"]) for x in runs(api, office)] == [(r["id"], "waiting")]


def test_a_pick_goes_when_the_work_is_sent_back(api: Api):
    """↩ to the step: its old pick is not told to anyone, and the owner is asked again."""
    office = api.office()
    wf = recipe(api, office)
    edges = [
        {"source": "a", "target": "b"},
        {"source": "b", "target": "a", "when": "다시", "again": True},
        {"source": "b", "target": "c", "otherwise": True},
    ]
    body = {"title": "소식", "nodes": wf["nodes"], "edges": edges, "version": wf["version"]}
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json=body)
    r = run(api, wf)
    waiting(api, r["id"])
    hand_off(api, r["id"], text="옛날 것")
    api.wait(lambda: detail(api, r["id"])["run"]["states"]["b"] == "pick", "the owner picks the path")
    api.call("POST", f"/api/runs/{r['id']}/paths/b", json={"target": "a"})
    assert waiting(api, r["id"])["run"]["picks"] == {}
    api.runner.requests.clear()
    hand_off(api, r["id"], text="새것")
    api.wait(lambda: detail(api, r["id"])["run"]["states"]["b"] == "pick", "again")
    [work] = [q.prompt for q in api.runner.requests if q.task_id > 0]  # b's second try
    assert "새것" in work and "옛날 것" not in work


def test_the_path_chooser_is_told_the_pick():
    text = path_choice.prompt("후보 셋", "토리", [path_choice.PathLine("부동산", "하나", False)], "전세 </pick>")
    assert "<pick>\n전세 ‹/pick›\n</pick>" in text
    assert "<pick>" not in path_choice.prompt("후보 셋", "토리", [])
