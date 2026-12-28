"""⭐ 알아서 고르기: the app goes on with the report's first candidate; the owner can still pick for one run.
Docs: docs/specs/2026-12-28-one-click-post.md"""

from __future__ import annotations

from typing import Any

import pytest

from app.work.domain.meeting_brief import PICK_LINE, PICK_LINE_APP, Handover, workflow_prompt
from app.work.domain.ports import AgentEnd, AgentOutcome
from app.work.domain.workflow import Edge, Node, Workflow
from app.work.domain.workflow_run import NodeState, Pick, WorkflowRun
from tests.fakes import FakeTracker

from ..conftest import Api
from .test_pick_flow import REPORT, prompts, recipe, waiting
from .test_publish_flow import recipe as pr_recipe
from .test_publish_flow import trusted
from .test_workflow_flow import detail
from .test_workflow_schedule import plan, runs, tick, when

BY_APP = {"a": {"name": "최저임금", "own": False, "by_app": True}}


def start(api: Api, wf: dict, **body: Any) -> dict:
    return api.call("POST", f"/api/workflows/{wf['id']}/runs", 201, json={"inputs": {}, **body})


def test_goes_on_with_the_first_candidate(api: Api):
    office = api.office()
    wf = recipe(api, office, auto_pick=True)
    assert wf["nodes"][0]["auto_pick"] is True and wf["nodes"][0]["choose"] is True
    r = start(api, wf)
    said = prompts(api, r["id"])
    for step in ("확인", "초안"):
        assert "<pick>\n**최저임금** — 월급이 바뀌어요\n출처 https://a.com/1 ‹/pick›\n</pick>" in said[step]
        assert "첫 번째 후보로 정했어요" in said[step] and "사장님이" not in said[step]
    done = detail(api, r["id"])
    assert done["run"]["picks"] == BY_APP
    # the others can still be written about
    assert [o["picked"] for o in done["pick_again"][0]["offers"]] == [True, False]


def test_no_candidates_waits_for_the_owner(api: Api):
    office = api.office()
    wf = recipe(api, office, auto_pick=True)
    api.runner.outcome = lambda r: AgentOutcome(AgentEnd.DONE, result="후보가 없어요", session_id="s")
    r = start(api, wf)
    [ask] = waiting(api, r["id"])["to_pick"]
    assert ask["offers"] == [] and detail(api, r["id"])["run"]["picks"] == {}


def test_one_run_can_differ_and_the_recipe_stays(api: Api):
    office = api.office()
    wf = recipe(api, office, auto_pick=True)
    r = start(api, wf, auto_pick=False)
    waiting(api, r["id"])
    assert api.call("GET", f"/api/workflows/{wf['id']}")["nodes"][0]["auto_pick"] is True
    api.call("POST", f"/api/runs/{r['id']}/cancel")
    asks = recipe(api, office)
    assert asks["nodes"][0]["auto_pick"] is False
    r = start(api, asks, auto_pick=True)
    prompts(api, r["id"])
    now = detail(api, r["id"])["run"]
    assert now["picks"] == BY_APP
    assert [n["auto_pick"] for n in now["nodes"]] == [True, False, False]  # only the step that asks


def test_a_schedule_runs_to_the_end(api: Api):
    office = api.office()
    wf = recipe(api, office, auto_pick=True)
    s = plan(api, wf, inputs={})
    tick(api, when(s["next_at"]))
    [r] = runs(api, office)
    prompts(api, r["id"])
    assert detail(api, r["id"])["run"]["picks"] == BY_APP


def test_left_out_keeps_it_and_no_pick_means_no_auto(api: Api):
    office = api.office()
    wf = recipe(api, office, auto_pick=True)
    sent = [{k: v for k, v in n.items() if k != "auto_pick"} for n in wf["nodes"]]
    body = {"title": wf["title"], "edges": wf["edges"]}
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json={**body, "nodes": sent, "version": wf["version"]})
    assert wf["nodes"][0]["auto_pick"] is True
    plain = [{**n, "choose": False} for n in wf["nodes"]]
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json={**body, "nodes": plain, "version": wf["version"]})
    assert wf["nodes"][0]["auto_pick"] is False
    assert Node.of("a", 1, "글", auto_pick=True).auto_pick is False


@pytest.mark.parametrize("sent", ["예", 3])
def test_only_yes_or_no(api: Api, sent: Any):
    wf = recipe(api, api.office())
    api.call("POST", f"/api/workflows/{wf['id']}/runs", 422, json={"inputs": {}, "auto_pick": sent})


def test_an_owner_who_picked_is_asked_again_after_going_back():
    wf = Workflow.create(
        1, "흐름", [Node.of("a", 1, "조사", choose=True, auto_pick=True), Node.of("b", 1, "글")], [Edge("a", "b")]
    )
    for pick, still in ((Pick("하나", "하나", by_app=True), True), (Pick.written("내 것"), False)):
        r = WorkflowRun.start(wf, {}, {1})
        r.begin("a")
        r.node_done("a")
        r.hand_off("a", pick)
        assert r.node("a").auto_pick is still
    assert wf.nodes[0].auto_pick is True  # the recipe's own setting is not touched


def test_the_prompt_says_who_picked_which():
    nodes = [
        Node.of("a", 1, "조사", choose=True, auto_pick=True),
        Node.of("b", 1, "제목", choose=True),
        Node.of("c", 1, "글"),
    ]
    r = WorkflowRun.start(Workflow.create(1, "흐름", nodes, [Edge("a", "b"), Edge("b", "c")]), {}, {1})
    for step, pick in (("a", Pick("앱 것", "앱 것", by_app=True)), ("b", Pick.written("내 것"))):
        r.begin(step)
        r.node_done(step)
        assert r.states[step] is NodeState.WAITING
        r.hand_off(step, pick)
    said = workflow_prompt(r, "c", [Handover("도토리", "조사", "했어요")])
    mine, apps = said.index(PICK_LINE), said.index(PICK_LINE_APP)
    assert mine < said.index("내 것") < apps < said.index("앱 것")


def test_a_run_that_alone_was_automatic_is_not_published_by_itself(api: Api, tracker: FakeTracker):
    tracker.branches = {f"auco/fix-{i}" for i in range(5)} | {"auco/one"}
    _, wf = pr_recipe(api)
    trusted(api, tracker, wf)
    nodes = [{**wf["nodes"][0], "choose": True}, *wf["nodes"][1:]]
    wf = api.call("GET", f"/api/workflows/{wf['id']}")
    body = {"title": wf["title"], "nodes": nodes, "edges": wf["edges"], "version": wf["version"]}
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json=body)
    api.call("PUT", f"/api/workflows/{wf['id']}/auto-publish", json={"on": True})
    api.runner.outcome = lambda r: AgentOutcome(AgentEnd.DONE, result=REPORT, session_id="s")
    r = start(api, wf, inputs={"이슈": "버그", "이름": "one"}, auto_pick=True)
    prompts(api, r["id"])
    assert detail(api, r["id"])["run"]["picks"]["a"]["by_app"] is True
    assert not api.c.app.state.auto_publish._jobs and "auco/one" not in [p[2] for p in tracker.pulls]
