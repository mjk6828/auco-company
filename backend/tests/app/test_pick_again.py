"""🙋 다른 후보로 또 하기: another pick from a finished run goes on as a new run, without the research again.
Docs: docs/specs/2026-12-26-pick-again.md"""

from __future__ import annotations

from dataclasses import replace
from datetime import timedelta
from typing import Any

import pytest

from app.shared.domain import Conflict
from app.work.domain.found_pages import FoundPages
from app.work.domain.ports import AgentEnd, AgentOutcome
from app.work.domain.workflow import Edge, Node, Workflow
from app.work.domain.workflow_run import NodeState, Pick, RunStatus, WorkflowRun
from tests.fakes import FakeTracker

from ..conftest import Api
from .test_pick_flow import hand_off, prompts, recipe, waiting
from .test_publish_flow import recipe as publishing
from .test_usage_flow import USED
from .test_workflow_flow import detail, run
from .test_workflow_schedule import plan, runs, tick, when


def finished(api: Api, office: dict, choice: int = 1) -> tuple[dict, dict]:
    wf = recipe(api, office)
    r = run(api, wf)
    [ask] = waiting(api, r["id"])["to_pick"]
    assert detail(api, r["id"])["pick_again"] == []
    hand_off(api, r["id"], choice=choice, task_id=ask["task_id"])
    prompts(api, r["id"])
    return wf, detail(api, r["id"])


def again(api: Api, run_id: int, status: int = 201, step: str = "a", **body: Any) -> dict:
    return api.call("POST", f"/api/runs/{run_id}/nodes/{step}/pick-again", status, json=body)


def test_another_candidate_goes_on_as_a_new_run_without_the_research(api: Api):
    office = api.office()
    _, old = finished(api, office)
    [ask] = old["pick_again"]
    assert [(o["name"], o["picked"]) for o in ask["offers"]] == [("최저임금", True), ("전세대출", False)]
    api.runner.requests.clear()
    new = again(api, old["run"]["id"], choice=2, task_id=ask["task_id"])
    assert new["id"] != old["run"]["id"] and new["again_of"] == old["run"]["id"]
    said = prompts(api, new["id"])
    assert "조사" not in said and "전세대출 — 나이 기준\n</pick>" in said["확인"] and "전세대출" in said["초안"]
    assert "브리핑이에요." in said["확인"]  # the research is handed on as before
    after = detail(api, new["id"])
    first = after["tasks"][0]
    assert (first["node_id"], first["status"], first["cost_usd"]) == ("a", "done", None)
    [line] = api.call("GET", f"/api/tasks/{first['id']}/events")
    assert f"실행 #{old['run']['id']}에서" in line["summary"]
    # the old run stays, and both know what was picked; one picked from the new run belongs to the same research
    assert detail(api, old["run"]["id"])["run"] == old["run"]
    for r in (old["run"]["id"], new["id"]):
        assert [o["picked"] for o in detail(api, r)["pick_again"][0]["offers"]] == [True, True]
    third = again(api, new["id"], text="유가")
    assert third["again_of"] == old["run"]["id"] and third["picks"] == {
        "a": {"name": "유가", "own": True, "by_app": False}
    }
    assert "유가" in prompts(api, third["id"])["초안"]


def test_what_cannot_be_picked_again(api: Api):
    office = api.office()
    wf, old = finished(api, office)
    r, task = old["run"]["id"], old["pick_again"][0]["task_id"]
    again(api, r, 400)
    again(api, r, 400, choice=3, task_id=task)
    again(api, r, 409, choice=2, task_id=task + 1)
    again(api, r, 409, step="b", text="유가")
    again(api, r, 400, step="없음", text="유가")
    again(api, 999, 404, text="유가")
    live = run(api, wf)
    waiting(api, live["id"])
    again(api, live["id"], 409, text="유가")  # its own pick is still to come
    assert [x["id"] for x in runs(api, office)] == [live["id"], r]
    second = again(api, r, choice=2, task_id=task)  # one that only waits for its pick is in nobody's way
    prompts(api, second["id"])


def test_not_while_the_recipe_works(api: Api):
    office = api.office()
    wf, old = finished(api, office)
    api.runner.hold = True
    live = run(api, wf)
    api.wait(lambda: api.runner.running(), "working")
    assert "일하고" in again(api, old["run"]["id"], 409, text="유가")["detail"]
    api.runner.release(api.runner.running()[0])
    waiting(api, live["id"])


def test_a_scheduled_run_nobody_picked_for_can_still_be_used(api: Api):
    office = api.office()
    wf = recipe(api, office)
    s = plan(api, wf, inputs={})
    tick(api, when(s["next_at"]))
    [first] = runs(api, office)
    waiting(api, first["id"])
    tick(api, when(s["next_at"]) + timedelta(days=1))
    [ask] = detail(api, first["id"])["pick_again"]
    new = again(api, first["id"], choice=1, task_id=ask["task_id"])
    assert new["schedule_id"] is None
    assert "최저임금" in prompts(api, new["id"])["초안"]


def test_a_failed_step_later_on_starts_over(api: Api):
    office = api.office()
    wf = recipe(api, office)
    usual = api.runner.outcome
    api.runner.outcome = lambda r: (
        AgentOutcome(AgentEnd.FAILED, error="멈춤", session_id="s") if r.prompt.startswith("초안") else usual(r)
    )
    r = run(api, wf)
    waiting(api, r["id"])
    hand_off(api, r["id"], text="하나")
    api.wait(lambda: detail(api, r["id"])["run"]["status"] == "failed", "stopped")
    api.runner.outcome = usual
    new = again(api, r["id"], text="둘")
    assert new["states"]["a"] == "done" and new["failure"] is None
    assert "둘" in prompts(api, new["id"])["확인"]


def test_the_unattended_check_does_not_count_it(api: Api):
    office = api.office()
    wf, old = finished(api, office)
    prompts(api, again(api, old["run"]["id"], text="유가")["id"])
    assert api.call("GET", f"/api/workflows/{wf['id']}/readiness")["runs_seen"] == 1


def test_the_failed_run_waits_while_the_new_one_works(api: Api):
    office = api.office()
    wf = recipe(api, office)
    usual = api.runner.outcome
    api.runner.outcome = lambda r: (
        AgentOutcome(AgentEnd.FAILED, error="멈춤", session_id="s") if r.prompt.startswith("초안") else usual(r)
    )
    r = run(api, wf)
    waiting(api, r["id"])
    hand_off(api, r["id"], text="하나")
    api.wait(lambda: detail(api, r["id"])["run"]["status"] == "failed", "stopped")
    api.runner.outcome, api.runner.hold = usual, True
    new = again(api, r["id"], text="둘")
    api.call("POST", f"/api/runs/{r['id']}/retry", 409)
    api.runner.hold = False
    api.wait(lambda: api.runner.running(), "working")
    api.runner.release(api.runner.running()[0])
    prompts(api, new["id"])
    api.call("POST", f"/api/runs/{r['id']}/retry")
    api.wait(lambda: detail(api, r["id"])["run"]["status"] == "done", "retried")


def test_the_recipe_mean_is_of_whole_runs(api: Api):
    office = api.office()
    wf = recipe(api, office)
    usual = api.runner.outcome
    api.runner.outcome = lambda r: replace(usual(r), usage=USED)
    r = run(api, wf)
    waiting(api, r["id"])
    hand_off(api, r["id"], text="하나")
    prompts(api, r["id"])
    prompts(api, again(api, r["id"], text="둘")["id"])
    [mean] = api.call("GET", f"/api/offices/{office['id']}/recipe-usage")
    assert (mean["runs"], mean["avg_tokens"]) == (1, 90)  # three steps, not a mean with the two of the new run


def test_it_never_goes_into_the_first_runs_pull_request(api: Api, tracker: FakeTracker):
    """The blanks are the same, so is the branch: 🤖 leaves it alone, and 📤 is refused once the branch went up."""
    tracker.branches = {f"auco/fix-{i}" for i in range(6)}
    office, wf = publishing(api)
    nodes = [{**n, "confirm": n["id"] == "a", "choose": n["id"] == "a"} for n in wf["nodes"]]
    body = {k: wf[k] for k in ("title", "edges", "version", "publish_to", "publish_stage")}
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json={**body, "nodes": nodes})

    def whole(i: int) -> int:
        r = run(api, wf, 이슈="버그", 이름=f"fix-{i}")
        waiting(api, r["id"])
        hand_off(api, r["id"], text="하나")
        api.wait(lambda: detail(api, r["id"])["run"]["status"] == "done", "done")
        return r["id"]

    for i in range(5):
        last = whole(i)
        api.call("POST", f"/api/runs/{last}/publish", 201, json={"title": f"t{i}"})
        api.call("PUT", f"/api/runs/{last}/rating", json={"rating": "used"})
    api.call("PUT", f"/api/workflows/{wf['id']}/auto-publish", json={"on": True})
    new = again(api, last, text="둘")["id"]
    api.wait(lambda: detail(api, new)["run"]["status"] == "done", "done")
    assert not api.c.app.state.auto_publish._jobs and len(tracker.pulls) == 5
    assert f"#{last}이 이 브랜치(auco/fix-4)" in api.call("GET", f"/api/runs/{new}/publish")["problem"]
    api.call("POST", f"/api/runs/{new}/publish", 400, json={"title": "또"})
    assert len(tracker.pulls) == 5
    assert api.call("GET", f"/api/workflows/{wf['id']}")["publish_stage"] == "auto"


# ---------- the aggregate ----------

A, B, C, D = (Node(i, 1, "일") for i in "abcd")
WEB = "@web-gov"


def picture(*nodes: Node, edges: tuple[Edge, ...]) -> Workflow:
    return Workflow(1, "t", nodes, edges, id=7)


def over(wf: Workflow, states: dict[str, NodeState], **more: Any) -> WorkflowRun:
    status = more.pop("status", RunStatus.DONE)
    return WorkflowRun(1, 7, "t", wf.nodes, wf.edges, states=states, status=status, id=4, **more)


def test_only_grants_the_recipe_still_gives_go_on():
    ask = Node("a", 1, "조사", True, grants=(WEB, "@look-files"), choose=True)
    old = picture(ask, Node("b", 1, "글", grants=(WEB,)), edges=(Edge("a", "b"),))
    r = over(old, {"a": NodeState.DONE, "b": NodeState.DONE})
    now = picture(
        Node("a", 1, "조사", True, grants=(WEB, "@web-found")), Node("b", 2, "글", grants=(WEB,)), edges=old.edges
    )
    assert [n.grants for n in r.pick_again("a", Pick.written("x"), {1}, now)[0].nodes] == [(WEB,), ()]
    assert [n.grants for n in r.pick_again("a", Pick.written("x"), {1}, None)[0].nodes] == [(), ()]
    with pytest.raises(Conflict, match="사무실에 없어요"):
        r.pick_again("a", Pick.written("x"), {2}, now)


def test_what_is_not_after_the_pick_stays_and_the_rest_forgets_its_rounds():
    """a(pick) → b → c, b ↩ a; d beside them is done already."""
    ask = Node("a", 1, "조사", True, choose=True)
    edges = (Edge("a", "b"), Edge("b", "a", "다시", False, True), Edge("b", "c", "", True), Edge("d", "c"))
    wf = picture(ask, B, C, D, edges=edges)
    done = dict.fromkeys("abcd", NodeState.DONE)
    took = [{"node": "b", "source": "b", "target": "a", "again": True}, {"node": "b", "source": "b", "target": "c"}]
    r = over(wf, done, rounds={"b>a": 2}, choices=took, picked={"a": Pick("옛", "옛")})
    new, kept = r.pick_again("a", Pick.written("새"), {1}, wf)
    assert new.rounds == {} and new.choices == [] and sorted(kept) == ["a", "d"]
    assert new.ready() == ["b"] and new.picked["a"].name == "새" and r.picked["a"].name == "옛"


def test_a_branch_cut_off_before_its_path_is_left_to_the_owner():
    ask = Node("a", 1, "조사", True, choose=True)
    wf = picture(ask, B, C, D, edges=(Edge("a", "b"), Edge("c", "d", "좋으면"), Edge("c", "b", "", True)))
    states = {"a": NodeState.DONE, "b": NodeState.SKIPPED, "c": NodeState.DONE, "d": NodeState.SKIPPED}
    new, kept = over(wf, states, status=RunStatus.CANCELLED).pick_again("a", Pick.written("x"), {1}, wf)
    assert new.states["c"] is NodeState.PICK and new.status is RunStatus.WAITING and sorted(kept) == ["a", "c"]


@pytest.mark.parametrize("beside", [{"choose": True}, {}])
def test_a_check_or_pick_the_owner_never_gave_is_asked_for(beside: dict):
    """■ marks a step that still waited for the owner as done: the new run does not take that for a yes."""
    ask = Node("a", 1, "조사", True, choose=True)
    wf = picture(ask, Node("b", 1, "일", True, **beside), C, edges=(Edge("a", "c"), Edge("b", "c")))
    r = over(wf, {"a": NodeState.WAITING, "b": NodeState.WAITING, "c": NodeState.PENDING}, status=RunStatus.WAITING)
    r.cancel()
    new, kept = r.pick_again("a", Pick.written("x"), {1}, wf)
    assert new.states["b"] is NodeState.WAITING and new.ready() == [] and new.status is RunStatus.WAITING
    assert sorted(kept) == ["a", "b"]


def test_a_check_already_given_is_not_asked_again():
    ask = Node("b", 1, "조사", True, choose=True)
    wf = picture(Node("a", 1, "일", True), ask, C, edges=(Edge("a", "b"), Edge("b", "c")))
    states = {"a": NodeState.DONE, "b": NodeState.DONE, "c": NodeState.SKIPPED}
    new, _ = over(wf, states, status=RunStatus.CANCELLED).pick_again("b", Pick.written("x"), {1}, wf)
    assert new.states["a"] is NodeState.DONE and new.ready() == ["c"]


def test_a_step_waiting_beside_a_failed_one_keeps_its_work():
    ask = Node("a", 1, "조사", True, choose=True)
    wf = picture(ask, B, Node("d", 1, "일", True), edges=(Edge("a", "b"),))
    states = {"a": NodeState.DONE, "b": NodeState.FAILED, "d": NodeState.WAITING}
    new, kept = over(wf, states, status=RunStatus.FAILED).pick_again("a", Pick.written("x"), {1}, wf)
    assert new.states["d"] is NodeState.WAITING and new.ready() == ["b"] and sorted(kept) == ["a", "d"]


def test_the_last_step_offers_nothing_to_pick_again():
    wf = picture(A, Node("b", 1, "글", True, choose=True), edges=(Edge("a", "b"),))
    assert over(wf, {"a": NodeState.DONE, "b": NodeState.DONE}).can_pick_again() == []


def test_pages_the_research_found_were_seen():
    found = FoundPages()
    found.add((1, "x"), ["https://a.com/1"])
    found.take_over((2, "y"), (1, "x"))
    found.take_over((3, "z"), (9, "없음"))
    assert found.has((2, "y"), "https://a.com/1") and not found.has((3, "z"), "https://a.com/1")
