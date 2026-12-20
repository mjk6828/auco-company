"""📤 발행: a finished run goes up as a GitHub PR only when the owner presses 올리기 — or, 🤖, when the owner took
the app's suggestion — to a target fixed by saved values; every try is recorded; failures and 👎 turn 🤖 off."""

from __future__ import annotations

from typing import Any

from tests.fakes import FakeTracker

from ..conftest import Api
from .test_workflow_flow import answer, node, run, save, setup, wait_run

TARGET = {"kind": "github_pr", "branch_blank": "이름"}


def recipe(api: Api, stage: str = "confirm", **extra: Any) -> tuple[dict, dict]:
    api.runner.outcome = answer()
    office, people = setup(api, 2)
    body = {
        "title": "이슈 처리",
        "nodes": [node("a", people[0], "{이슈} 설계"), node("b", people[1], "{이름} 구현")],
        "edges": [{"source": "a", "target": "b"}],
        "publish_to": TARGET,
        "publish_stage": stage,
        **extra,
    }
    return office, save(api, office, body)


def finished(api: Api, wf: dict, name: str = "fix-login") -> dict:
    started = run(api, wf, 이슈="로그인 버그", 이름=name)
    return wait_run(api, started["id"], "done")["run"]


def test_a_recipe_without_a_target_stays_before_publishing(api: Api):
    office, people = setup(api, 1)
    body = {"title": "글", "nodes": [node("a", people[0], "{이름} 글")], "publish_stage": "confirm"}
    assert "올릴 곳을 먼저" in api.call("POST", f"/api/offices/{office['id']}/workflows", 400, json=body)["detail"]
    body["publish_stage"] = "auto"
    assert "제안한 뒤" in api.call("POST", f"/api/offices/{office['id']}/workflows", 400, json=body)["detail"]
    body |= {"publish_stage": "confirm", "publish_to": {"kind": "naver_blog", "branch_blank": "이름"}}
    api.call("POST", f"/api/offices/{office['id']}/workflows", 400, json=body)


def test_the_owner_previews_edits_and_publishes_once(api: Api, tracker: FakeTracker):
    tracker.branches = {"auco/fix-login"}
    office, wf = recipe(api)
    assert wf["publish_to"] == TARGET and wf["publish_stage"] == "confirm"
    done = finished(api, wf)

    look = api.call("GET", f"/api/runs/{done['id']}/publish")
    assert (look["repo"], look["branch"], look["problem"]) == ("o/r", "auco/fix-login", None)
    assert look["title"] == "이슈 처리: fix-login" and look["body"] == "fix-login 구현 했어요"  # the 결과물
    assert tracker.pulls == []  # a preview sends nothing

    pub = api.call("POST", f"/api/runs/{done['id']}/publish", 201, json={"title": "로그인 고침", "body": "고쳤어요"})
    assert pub["status"] == "published" and pub["url"] == "https://github.com/o/r/pull/1" and not pub["auto"]
    assert tracker.pulls == [(office["workdir"], "o/r", "auco/fix-login", "로그인 고침", "고쳤어요")]
    assert "이미 올렸어요" in api.call("POST", f"/api/runs/{done['id']}/publish", 409, json={"title": "또"})["detail"]
    assert api.call("GET", f"/api/runs/{done['id']}/publish")["published"] == pub["url"]
    record = api.call("GET", f"/api/workflows/{wf['id']}/publications")
    assert [p["id"] for p in record["items"]] == [pub["id"]] and not record["auto_ready"]


def test_where_it_goes_comes_only_from_saved_values(api: Api, tracker: FakeTracker):
    tracker.branches = {"auco/x"}
    _, wf = recipe(api)
    odd = finished(api, wf, name="Main; rm -rf ~")  # the blank decides the branch: only a-z, 0-9, -
    look = api.call("GET", f"/api/runs/{odd['id']}/publish")
    assert look["branch"] is None and "영문 소문자" in look["problem"]
    api.call("POST", f"/api/runs/{odd['id']}/publish", 400, json={"title": "x"})

    missing = finished(api, wf, name="nobranch")
    assert "브랜치(auco/nobranch)가" in api.call("GET", f"/api/runs/{missing['id']}/publish")["problem"]

    tracker.repo = None  # not a GitHub folder
    ok = finished(api, wf, name="x")
    assert "GitHub 저장소" in api.call("GET", f"/api/runs/{ok['id']}/publish")["problem"]
    assert tracker.pulls == []


def test_a_failed_or_unsure_try_is_recorded_and_said(api: Api, tracker: FakeTracker):
    tracker.branches = {"auco/fix-login"}
    _, wf = recipe(api)
    done = finished(api, wf)
    tracker.pr_fail = "이 저장소에 브랜치를 올릴 권한이 없어요."
    assert api.call("POST", f"/api/runs/{done['id']}/publish", 503, json={"title": "t"})["detail"] == tracker.pr_fail
    tracker.pr_fail, tracker.pr_unsure = None, True
    api.call("POST", f"/api/runs/{done['id']}/publish", 503, json={"title": "t"})
    items = api.call("GET", f"/api/workflows/{wf['id']}/publications")["items"]
    assert [p["status"] for p in items] == ["unsure", "failed"]
    tracker.pr_unsure = False
    api.call("POST", f"/api/runs/{done['id']}/publish", 201, json={"title": "t"})  # a failed try may go again


def test_auto_is_suggested_after_five_trusted_runs_then_publishes_by_itself(api: Api, tracker: FakeTracker):
    tracker.branches = {f"auco/fix-{i}" for i in range(8)}
    _, wf = recipe(api)
    api.call("PUT", f"/api/workflows/{wf['id']}/auto-publish", 409, json={"on": True})  # not suggested yet
    for i in range(5):
        done = finished(api, wf, name=f"fix-{i}")
        api.call("POST", f"/api/runs/{done['id']}/publish", 201, json={"title": f"t{i}"})
        api.call("PUT", f"/api/runs/{done['id']}/rating", json={"rating": "used"})
    assert api.call("GET", f"/api/workflows/{wf['id']}/publications")["auto_ready"]
    wf = api.call("PUT", f"/api/workflows/{wf['id']}/auto-publish", json={"on": True})
    assert wf["publish_stage"] == "auto"

    done = finished(api, wf, name="fix-5")
    api.wait(lambda: len(tracker.pulls) == 6, "automatic PR")
    item = api.call("GET", f"/api/workflows/{wf['id']}/publications")["items"][0]
    assert item["auto"] and item["run_id"] == done["id"] and item["branch"] == "auco/fix-5"
    api.call("PUT", f"/api/runs/{done['id']}/rating", json={"rating": "used"})  # announces the run again
    assert len(tracker.pulls) == 6  # once per run

    # a 👎 turns automatic off, with the reason on the card
    api.call("PUT", f"/api/runs/{done['id']}/rating", json={"rating": "unused"})
    wf = api.call("GET", f"/api/workflows/{wf['id']}")
    assert wf["publish_stage"] == "confirm" and "👎" in wf["auto_off_reason"]


def test_a_failed_automatic_publish_goes_back_to_asking(api: Api, tracker: FakeTracker):
    tracker.branches = {f"auco/fix-{i}" for i in range(6)}
    _, wf = recipe(api)
    for i in range(5):
        done = finished(api, wf, name=f"fix-{i}")
        api.call("POST", f"/api/runs/{done['id']}/publish", 201, json={"title": "t"})
        api.call("PUT", f"/api/runs/{done['id']}/rating", json={"rating": "used"})
    api.call("PUT", f"/api/workflows/{wf['id']}/auto-publish", json={"on": True})
    tracker.pr_fail = "GitHub의 같은 브랜치가 앞서 있어서 올리지 못했어요."
    finished(api, wf, name="fix-5")
    api.wait(
        lambda: api.call("GET", f"/api/workflows/{wf['id']}")["publish_stage"] == "confirm", "automatic turned off"
    )
    wf = api.call("GET", f"/api/workflows/{wf['id']}")
    assert tracker.pr_fail in wf["auto_off_reason"]
    assert api.call("GET", f"/api/workflows/{wf['id']}/publications")["items"][0]["status"] == "failed"
    # the owner can turn it off any time, and saving keeps the target unless it is sent
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json={**_body(wf), "publish_stage": "ready"})
    assert wf["publish_stage"] == "ready" and wf["publish_to"] == TARGET


def test_a_recipe_losing_its_branch_blank_loses_its_target(api: Api):
    _, wf = recipe(api)
    body = _body(wf)
    body["nodes"][1]["prompt"] = "구현"  # {이름} is gone
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json=body)
    assert wf["publish_to"] is None and wf["publish_stage"] == "ready"


def test_the_dev_kit_asks_before_its_pr(api: Api):
    made = api.call("POST", "/api/kits/dev-issue/install", 201, json={"workdir": str(api.workdir)})
    [wf] = api.call("GET", f"/api/offices/{made['office_id']}/workflows")
    assert wf["publish_stage"] == "confirm" and wf["publish_to"] == TARGET
    listed = {k["id"]: k for k in api.call("GET", "/api/kits")}
    assert listed["dev-issue"]["recipes"][0]["publish"] == "confirm"
    assert listed["blog-post"]["recipes"][0]["publish"] == "ready"


def _body(wf: dict) -> dict:
    return {
        "version": wf["version"],
        "title": wf["title"],
        "nodes": [{k: n[k] for k in ("id", "employee_id", "prompt", "confirm", "x", "y")} for n in wf["nodes"]],
        "edges": wf["edges"],
    }


def trusted(api: Api, tracker: FakeTracker, wf: dict, n: int = 5) -> list[dict]:
    runs = []
    for i in range(n):
        done = finished(api, wf, name=f"fix-{i}")
        api.call("POST", f"/api/runs/{done['id']}/publish", 201, json={"title": "t"})
        api.call("PUT", f"/api/runs/{done['id']}/rating", json={"rating": "used"})
        runs.append(done)
    return runs


def test_only_runs_started_after_auto_was_on_go_up_by_themselves(api: Api, tracker: FakeTracker):
    tracker.branches = {f"auco/fix-{i}" for i in range(6)} | {"auco/old"}
    _, wf = recipe(api)
    old = finished(api, wf, name="old")  # finished, never published
    trusted(api, tracker, wf)
    api.call("PUT", f"/api/workflows/{wf['id']}/auto-publish", json={"on": True})
    api.call("PUT", f"/api/runs/{old['id']}/rating", json={"rating": "edited"})  # announces the old run again
    assert not api.c.app.state.auto_publish._jobs  # nothing was started for it
    assert [p[2] for p in tracker.pulls if p[2] == "auco/old"] == []
    assert api.call("GET", f"/api/workflows/{wf['id']}")["publish_stage"] == "auto"


def test_changing_the_steps_turns_auto_off(api: Api, tracker: FakeTracker):
    tracker.branches = {f"auco/fix-{i}" for i in range(5)}
    _, wf = recipe(api)
    trusted(api, tracker, wf)
    wf = api.call("PUT", f"/api/workflows/{wf['id']}/auto-publish", json={"on": True})
    same = api.call("PUT", f"/api/workflows/{wf['id']}", json={**_body(wf), "title": "새 제목"})
    assert same["publish_stage"] == "auto"  # a new title is not a new way of working
    body = _body(same)
    body["nodes"][0]["prompt"] = "{이슈} 설계를 짧게"
    changed = api.call("PUT", f"/api/workflows/{wf['id']}", json=body)
    assert changed["publish_stage"] == "confirm" and "고쳐서" in changed["auto_off_reason"]
