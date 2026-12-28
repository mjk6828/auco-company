"""⭐ 알아서 고르기: the app goes on with the report's first candidate; the owner can still pick for one run.
Docs: docs/specs/2026-12-28-one-click-post.md"""

from __future__ import annotations

from typing import Any

import pytest

from app.work.domain.ports import AgentEnd, AgentOutcome
from app.work.domain.workflow import Node

from ..conftest import Api
from .test_pick_flow import prompts, recipe, waiting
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
