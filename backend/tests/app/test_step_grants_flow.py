"""🔑 단계 허락: saved with a recipe step (only bundles and checked rules), kept by an editor that leaves them out,
dropped for a new employee, never touched by ✨·💬 drafts."""

from __future__ import annotations

from app.work.application.use_cases import STEP_RUN_LATER
from app.work.domain.grants import ONE_AT_A_TIME
from app.work.domain.workflow import STEP_GONE
from tests.fakes import FakeRunner

from ..conftest import Api
from .test_approval_flow import ask, pending, wait_pending
from .test_workflow_draft_flow import current, drawing, revised
from .test_workflow_flow import detail, node, run, save, setup


def test_grant_kinds_are_listed(api: Api):
    kinds = api.call("GET", "/api/grant-kinds")
    assert [k["key"] for k in kinds][:3] == ["@git-look", "@git-save", "@mkdir"] and len(kinds) == 6
    assert [k["all"] for k in kinds] == [False] * 3 + [True] * 3
    assert kinds[1]["label"] == "📝 git 새 브랜치에 기록" and "git add <파일>" in kinds[1]["rules"]
    assert not any(":*" in r for k in kinds for r in k["rules"])  # plain examples, not claude rules
    assert all(k["about"] for k in kinds)


def test_grants_are_saved_checked_and_kept_when_left_out(api: Api):
    office, people = setup(api, 2)
    a, b = people
    body = {
        "title": "기록",
        "nodes": [node("n1", a, grants=["@git-save", "Bash(npm test)"]), node("n2", b)],
        "edges": [{"source": "n1", "target": "n2"}],
    }
    wf = save(api, office, body)
    assert [n["grants"] for n in wf["nodes"]] == [["@git-save", "Bash(npm test)"], []]
    bad = {**body, "nodes": [node("n1", a, grants=["Bash(git push:*)"]), node("n2", b)]}
    assert "묶음" in save(api, office, bad, 400)["detail"]

    # an editor that leaves grants out keeps them; [] clears
    plain = {**body, "nodes": [node("n1", a), node("n2", b)], "version": wf["version"]}
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json=plain)
    assert wf["nodes"][0]["grants"] == ["@git-save", "Bash(npm test)"]
    cleared = {**plain, "nodes": [node("n1", a, grants=[]), node("n2", b, grants=["@mkdir"])], "version": wf["version"]}
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json=cleared)
    assert [n["grants"] for n in wf["nodes"]] == [[], ["@mkdir"]]
    # a new employee on n2: its grants go
    swapped = {**plain, "nodes": [node("n1", a), node("n2", a)], "version": wf["version"]}
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json=swapped)
    assert wf["nodes"][1]["grants"] == []
    assert api.call("GET", f"/api/workflows/{wf['id']}")["nodes"][1]["grants"] == []


def test_drafts_never_see_or_set_grants(api: Api, runner: FakeRunner):
    office, people = setup(api, 2)
    drawing(runner, revised(people))
    now = current(people)
    now["nodes"][0]["grants"] = ["@git-save", "Bash(echo SECRET-GRANT)"]
    d = api.call("POST", f"/api/offices/{office['id']}/workflows/draft", json={"ask": "짧게", "current": now})
    assert all("grants" not in n for n in d["nodes"])
    req = runner.requests[-1]
    assert "@git-save" not in req.prompt and "SECRET-GRANT" not in req.prompt and not req.allowed_tools


# ---------- 🔑 실행 연결: --allowedTools, the hint, approvals ----------


def recipe(api: Api, mode: str = "acceptEdits", grants: list[str] | None = None) -> tuple[dict, dict, dict]:
    """A one-step recipe "{이름} 기록" by 토리 (the step's grants as given), started and held at its step."""
    api.runner.hold = True
    office = api.office()
    emp = api.hire(office["id"], permission_mode=mode)
    body = {"title": "기록", "nodes": [node("n1", emp, "{이름} 기록", grants=grants or [])], "edges": []}
    wf = save(api, office, body)
    r = run(api, wf, 이름="a")
    api.wait(lambda: len(detail(api, r["id"])["tasks"]) == 1, "the step's task")
    task = detail(api, r["id"])["tasks"][0]
    api.wait_running(task["id"])
    return office, wf, task


def request_of(api: Api, task_id: int):  # type: ignore[no-untyped-def]
    return next(r for r in api.runner.requests if r.task_id == task_id)


def test_a_steps_grants_go_to_claude_with_the_hint(api: Api):
    office, wf, task = recipe(api, grants=["@mkdir", "Bash(npm test)"])
    req = request_of(api, task["id"])
    assert req.allowed_tools == ("Bash(npm test)",)  # the exact rule only: the bundle is checked by the app
    assert ONE_AT_A_TIME in req.system_prompt
    assert any("🔑 이 단계에서 묻지 않는 일: 📁 폴더 만들기, Bash(npm test)" in s for s in api.logs(task["id"]))
    # covered requests never ask (a bundle's grammar, an exact rule); others do
    assert ask(api, task["id"], "mkdir -p docs/a").result(timeout=5).allow
    assert ask(api, task["id"], "npm test").result(timeout=5).allow
    ask(api, task["id"], "mkdir a && rm -rf b")
    [a] = wait_pending(api, office["id"])
    assert a["step"] == {"node": "n1", "name": "1. 토리", "offer": None} and a["run_id"] == task["run_id"]


def test_an_order_gets_no_hint_and_no_step(api: Api):
    api.runner.hold = True
    office = api.office()
    emp = api.hire(office["id"])
    task = api.order(emp["id"])
    api.wait_running(task["id"])
    assert ONE_AT_A_TIME not in request_of(api, task["id"]).system_prompt
    ask(api, task["id"], "git add a")
    [a] = wait_pending(api, office["id"])
    assert a["step"] is None and a["run_id"] is None
    body = {"allow": True, "remember_step": True}
    assert (
        api.call("POST", f"/api/approvals/{a['id']}/decision", 400, json=body)["detail"]
        == "이 요청은 단계에 기억할 수 없어요."
    )


def test_plan_employees_get_no_step_grants(api: Api):
    _, _, task = recipe(api, mode="plan", grants=["@mkdir", "Bash(npm test)"])
    req = request_of(api, task["id"])
    assert req.allowed_tools == () and ONE_AT_A_TIME not in req.system_prompt


def test_bypass_employees_get_no_one_at_a_time_hint(api: Api):
    _, _, task = recipe(api, mode="bypassPermissions", grants=["@mkdir"])
    req = request_of(api, task["id"])
    assert ONE_AT_A_TIME not in req.system_prompt and req.allowed_tools == ()


def test_a_bundle_lets_through_only_what_fits_its_grammar(api: Api):
    office, _, task = recipe(api, grants=["@git-save"])
    assert request_of(api, task["id"]).allowed_tools == ()  # nothing for claude to allow by itself
    assert ask(api, task["id"], "git add a").result(timeout=5).allow
    assert ask(api, task["id"], "git switch -c auco/clean-up").result(timeout=5).allow
    sneaky = ask(api, task["id"], "git add a & touch b")
    [a] = wait_pending(api, office["id"])
    assert a["summary"] == "Bash: git add a & touch b" and a["step"]["offer"] is None
    api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": False})
    assert not sneaky.result(timeout=5).allow
    forced = ask(api, task["id"], "git add -f secret.txt")
    [b] = wait_pending(api, office["id"])
    assert b["step"]["offer"] == {"grant": "Bash(git add -f secret.txt)"}  # never the bundle
    api.call("POST", f"/api/approvals/{b['id']}/decision", json={"allow": False})
    assert not forced.result(timeout=5).allow


def test_remember_step_on_a_decided_request_is_a_conflict(api: Api):
    office, wf, task = recipe(api)
    answer = ask(api, task["id"], "git add a")
    [a] = wait_pending(api, office["id"])
    url = f"/api/approvals/{a['id']}/decision"
    api.call("POST", url, json={"allow": True})
    assert answer.result(timeout=5).allow
    # even with remember_step's own 400 checks (allow false), a decided request says so first
    for body in ({"allow": True, "remember_step": True}, {"allow": False, "remember_step": True}):
        assert api.call("POST", url, 409, json=body)["detail"] == "이미 처리된 승인 요청이에요."
    assert api.call("GET", f"/api/workflows/{wf['id']}")["nodes"][0]["grants"] == []


def test_remember_on_the_step_allows_saves_and_counts_for_the_rest_of_the_run(api: Api):
    office, wf, task = recipe(api)
    answer = ask(api, task["id"], "git add docs/a.md")
    [a] = wait_pending(api, office["id"])
    assert a["step"] == {
        "node": "n1",
        "name": "1. 토리",
        "offer": {"grant": "@git-save", "label": "📝 git 새 브랜치에 기록"},
    }
    url = f"/api/approvals/{a['id']}/decision"
    assert "허용할 때만" in api.call("POST", url, 400, json={"allow": False, "remember_step": True})["detail"]
    decided = api.call("POST", url, json={"allow": True, "remember_step": True})
    assert decided["status"] == "approved" and decided["note"] == ""
    assert answer.result(timeout=5).allow
    saved = api.call("GET", f"/api/workflows/{wf['id']}")
    assert saved["nodes"][0]["grants"] == ["@git-save"] and saved["version"] == wf["version"] + 1
    assert detail(api, task["run_id"])["run"]["nodes"][0]["grants"] == ["@git-save"]
    assert "✅ 허용됨 (이 단계에서 늘 허용: 📝 git 새 브랜치에 기록)" in api.logs(task["id"])
    # the same run's step asks again for a commit with a different message: allowed at once
    assert ask(api, task["id"], 'git commit -m "다른 글, 추가"').result(timeout=5).allow
    assert pending(api, office["id"]) == []


def test_a_plain_rule_is_remembered_as_is_and_other_waiting_asks_it_covers_go(api: Api):
    office, wf, task = recipe(api)
    first = ask(api, task["id"], "npm test")
    wait_pending(api, office["id"])
    second = ask(api, task["id"], "npm test")  # the same question waits on the same request
    [a] = wait_pending(api, office["id"])
    assert a["step"]["offer"] == {"grant": "Bash(npm test)"}
    api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True, "remember_step": True})
    assert first.result(timeout=5).allow and second.result(timeout=5).allow
    assert api.call("GET", f"/api/workflows/{wf['id']}")["nodes"][0]["grants"] == ["Bash(npm test)"]
    # the employee's own list is untouched
    assert api.employee(office["id"], a["employee_id"])["allowed_tools"] == []


def test_a_step_gone_from_the_recipe_is_allowed_once_and_said(api: Api):
    office, wf, task = recipe(api)
    answer = ask(api, task["id"], "git add a")
    [a] = wait_pending(api, office["id"])
    api.call("DELETE", f"/api/workflows/{wf['id']}", 204)
    decided = api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True, "remember_step": True})
    assert decided["status"] == "approved" and decided["note"] == STEP_GONE
    assert answer.result(timeout=5).allow
    assert f"✅ 허용됨 ({STEP_GONE})" in api.logs(task["id"])


def test_a_step_now_given_to_someone_else_is_not_granted(api: Api):
    office, wf, task = recipe(api)
    other = api.hire(office["id"], "하나")
    answer = ask(api, task["id"], "git add a")
    [a] = wait_pending(api, office["id"])
    body = {"title": "기록", "nodes": [node("n1", other, "{이름} 기록")], "edges": [], "version": wf["version"]}
    api.call("PUT", f"/api/workflows/{wf['id']}", json=body)
    decided = api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True, "remember_step": True})
    assert "담당이 바뀌어" in decided["note"] and answer.result(timeout=5).allow
    assert api.call("GET", f"/api/workflows/{wf['id']}")["nodes"][0]["grants"] == []


def test_a_run_copy_that_can_not_be_saved_is_said(api: Api, monkeypatch):
    office, wf, task = recipe(api)
    answer = ask(api, task["id"], "git add a")
    [a] = wait_pending(api, office["id"])
    runs = api.c.app.state.request_approval.runs  # type: ignore[attr-defined]  (the one run repository)
    monkeypatch.setattr(runs, "save", lambda run, expect=None: False)  # every try loses to another save
    decided = api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True, "remember_step": True})
    assert decided["status"] == "approved" and decided["note"] == STEP_RUN_LATER
    assert answer.result(timeout=5).allow
    assert api.call("GET", f"/api/workflows/{wf['id']}")["nodes"][0]["grants"] == ["@git-save"]
    assert f"✅ 허용됨 (이 단계에서 늘 허용: 📝 git 새 브랜치에 기록 — {STEP_RUN_LATER})" in api.logs(task["id"])


# ---------- 🧪 무인 준비 ----------


def readiness(api: Api, wf: dict) -> dict:
    return api.call("GET", f"/api/workflows/{wf['id']}/readiness")


def finish(api: Api, task: dict) -> None:
    api.release(task["id"])
    api.wait(lambda: detail(api, task["run_id"])["run"]["status"] == "done", "run done")


def again(api: Api, wf: dict) -> dict:
    r = run(api, wf, 이름="b")
    api.wait(lambda: len(detail(api, r["id"])["tasks"]) == 1, "the step's task")
    task = detail(api, r["id"])["tasks"][0]
    api.wait_running(task["id"])
    return task


def test_readiness_is_unknown_until_a_run_ends(api: Api):
    office, wf, task = recipe(api)
    assert readiness(api, wf) == {"runs_seen": 0, "status": "unknown", "steps": []}
    api.call("GET", "/api/workflows/9999/readiness", 404)


def test_readiness_lists_what_each_step_asked_and_what_still_would(api: Api):
    office, wf, task = recipe(api)
    url = "/api/approvals/{}/decision"
    yes = ask(api, task["id"], "git add docs/a.md")
    [a] = wait_pending(api, office["id"])
    api.call("POST", url.format(a["id"]), json={"allow": True})
    assert yes.result(timeout=5).allow
    no = ask(api, task["id"], "npm test")
    [b] = wait_pending(api, office["id"])
    api.call("POST", url.format(b["id"]), json={"allow": False})
    assert not no.result(timeout=5).allow
    left = ask(api, task["id"], "git add a && git commit -m x")
    wait_pending(api, office["id"])
    finish(api, task)  # the step ended with its question open: nobody answered it
    assert not left.result(timeout=5).allow

    seen = readiness(api, wf)
    assert (seen["runs_seen"], seen["status"]) == (1, "asks")
    [step] = seen["steps"]
    assert (step["node"], step["name"]) == ("n1", "1. 토리")
    by = {x["summary"]: x for x in step["asks"]}
    assert by["Bash: git add docs/a.md"] == {
        "plain": by["Bash: git add docs/a.md"]["plain"],
        "summary": "Bash: git add docs/a.md",
        "times": 1,
        "answered": "allowed",
        "covered": False,
        "offer": {"grant": "@git-save", "label": "📝 git 새 브랜치에 기록"},
        "maybe": False,
    }
    assert by["Bash: npm test"]["answered"] == "denied" and by["Bash: npm test"]["offer"] == {"grant": "Bash(npm test)"}
    joined = by["Bash: git add a && git commit -m x"]
    assert joined["answered"] == "timeout" and joined["offer"] is None and joined["plain"].startswith("컴퓨터에서")

    # the owner grants the bundle and the rule on the step: those would not ask any more
    body = {
        "title": "기록",
        "nodes": [node("n1", {"id": a["employee_id"]}, "{이름} 기록", grants=["@git-save", "Bash(npm test)"])],
        "edges": [],
        "version": wf["version"],
    }
    api.call("PUT", f"/api/workflows/{wf['id']}", json=body)
    seen = readiness(api, wf)
    covered = {x["summary"]: (x["covered"], x["offer"]) for x in seen["steps"][0]["asks"]}
    assert covered["Bash: git add docs/a.md"] == (True, None) and covered["Bash: npm test"] == (True, None)
    assert seen["status"] == "asks"  # the joined command still would


def test_readiness_counts_the_same_ask_across_runs_and_is_ok_once_covered(api: Api):
    office, wf, task = recipe(api)
    for _ in range(2):
        answer = ask(api, task["id"], "mkdir -p out")
        [a] = wait_pending(api, office["id"])
        api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True})
        assert answer.result(timeout=5).allow
        finish(api, task)
        task = again(api, wf)
    finish(api, task)  # a third run that asked nothing
    seen = readiness(api, wf)
    assert seen["runs_seen"] == 3 and seen["steps"][0]["asks"][0]["times"] == 2
    assert (seen["status"], seen["steps"][0]["asks"][0]["offer"]) == (
        "asks",
        {"grant": "@mkdir", "label": "📁 폴더 만들기"},
    )
    body = {
        "title": "기록",
        "nodes": [node("n1", {"id": a["employee_id"]}, "{이름} 기록", grants=["@mkdir"])],
        "edges": [],
        "version": api.call("GET", f"/api/workflows/{wf['id']}")["version"],
    }
    api.call("PUT", f"/api/workflows/{wf['id']}", json=body)
    assert readiness(api, wf)["status"] == "ok"


def test_readiness_offers_nothing_for_asks_from_someone_no_longer_on_the_step(api: Api):
    office, wf, task = recipe(api)
    answer = ask(api, task["id"], "git add docs/a.md")
    [a] = wait_pending(api, office["id"])
    api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": True})
    assert answer.result(timeout=5).allow
    finish(api, task)
    other = api.hire(office["id"], "하나")
    body = {"title": "기록", "nodes": [node("n1", other, "{이름} 기록")], "edges": [], "version": wf["version"]}
    api.call("PUT", f"/api/workflows/{wf['id']}", json=body)
    seen = readiness(api, wf)
    [step] = seen["steps"]
    assert step["name"] == "1. 하나" and seen["status"] == "asks"
    assert step["asks"][0]["covered"] is False and step["asks"][0]["offer"] is None


def test_a_bundles_git_waits_for_the_owner_while_the_folders_git_runs_code(api: Api):
    from pathlib import Path

    office, _, task = recipe(api, grants=["@git-save", "@mkdir"])
    hooks = Path(office["workdir"]) / ".git" / "hooks"
    hooks.mkdir(parents=True)
    (hooks / "pre-commit.sample").write_text("#!/bin/sh\n")
    assert ask(api, task["id"], "git add a").result(timeout=5).allow  # only samples: nothing runs
    (hooks / "pre-commit").write_text("#!/bin/sh\ntouch /tmp/x\n")  # what a file tool could have written
    held = ask(api, task["id"], "git add b")
    [a] = wait_pending(api, office["id"])
    assert a["summary"] == "Bash: git add b"
    assert ask(api, task["id"], "mkdir -p notes").result(timeout=5).allow  # not git: the bundle still lets it go
    api.call("POST", f"/api/approvals/{a['id']}/decision", json={"allow": False})
    assert not held.result(timeout=5).allow
