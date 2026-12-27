"""🌐 승인 횟수 줄이기: a step with the reading bundles isn't asked about pages the app saw in this run,
and is about any other address. Docs: docs/specs/2026-12-25-fewer-approvals.md"""

from __future__ import annotations

from concurrent.futures import Future
from pathlib import Path

from app.work.domain.found_pages import run_key
from app.work.domain.grants import MAX_GRANTS
from app.work.domain.ports import AgentOutput
from app.work.domain.task import LogKind

from ..conftest import Api
from .test_approval_flow import ask, pending, wait_pending
from .test_step_grants_flow import finish, readiness, recipe
from .test_workflow_flow import detail, node, run, save

PAGE = "https://news.example.com/view?id=1"


def read(api: Api, task_id: int, url: str) -> Future:
    request, portal = api.c.app.state.request_approval, api.c.portal  # type: ignore[attr-defined]
    assert portal is not None
    return portal.start_task_soon(request, task_id, "WebFetch", {"url": url, "prompt": "읽어줘"})


def found(api: Api, run_id: int, *urls: str) -> None:
    look = api.c.app.state.request_approval.look  # type: ignore[attr-defined]
    look.found.add(run_key(run_id, look.runs.get(run_id).created_at), urls)


def decide(api: Api, a: dict, status: int = 200, **body) -> dict:  # type: ignore[no-untyped-def,type-arg]
    return api.call("POST", f"/api/approvals/{a['id']}/decision", status, json={"allow": True, **body})


def test_a_found_page_is_read_at_once_and_any_other_address_is_asked(api: Api):
    office, _, task = recipe(api, grants=["@web-found"])
    found(api, task["run_id"], PAGE)
    assert read(api, task["id"], PAGE).result(timeout=5).allow
    assert read(api, task["id"], PAGE + "#top").result(timeout=5).allow
    assert f"✅ 이번 실행에서 찾은 페이지라 바로 허용했어요: WebFetch: {PAGE}" in api.logs(task["id"])
    held = read(api, task["id"], PAGE + "&d=secret")
    [a] = wait_pending(api, office["id"])
    assert a["step"]["unseen"] is True and a["step"]["offer"] == {"grant": "WebFetch(domain:news.example.com)"}
    assert "모든 단계" in decide(api, a, 400, remember_all=True)["detail"]
    decide(api, a)  # the owner looked and said yes: this very address is not asked again in this run
    assert held.result(timeout=5).allow
    assert read(api, task["id"], PAGE + "&d=secret").result(timeout=5).allow
    assert pending(api, office["id"]) == []


def test_without_the_bundle_a_found_page_is_asked_and_can_be_remembered(api: Api):
    office, _, task = recipe(api)
    found(api, task["run_id"], PAGE)
    read(api, task["id"], PAGE)
    [a] = wait_pending(api, office["id"])
    assert a["step"]["offer"] == {"grant": "@web-found", "label": "🌐 찾은 페이지 읽기", "all": True}
    assert "unseen" not in a["step"]
    decide(api, a, remember_step=True)
    other = "https://news.example.com/other"
    read(api, task["id"], other)
    assert wait_pending(api, office["id"])[0]["step"]["unseen"] is True


def test_a_refused_page_is_not_a_seen_one(api: Api):
    office, _, task = recipe(api, grants=["@web-found"])
    held = read(api, task["id"], PAGE)
    [a] = wait_pending(api, office["id"])
    decide(api, a, allow=False)
    assert not held.result(timeout=5).allow
    assert not read(api, task["id"], PAGE).result(timeout=5).allow


def test_what_a_runs_search_found_reaches_the_approval_desk(api: Api):
    """The runner's search result (AgentOutput.pages) is kept for the run and is no diary line."""
    whole = api.runner.outcome
    api.runner.hold = True
    office = api.office()
    emp = api.hire(office["id"])
    original = api.runner.run

    async def searching(request, on_output, on_session):  # type: ignore[no-untyped-def]
        await on_output(AgentOutput(LogKind.SYSTEM, "", (PAGE,)))
        return await original(request, on_output, on_session)

    api.runner.run = searching  # type: ignore[method-assign]
    body = {"title": "조사", "nodes": [node("n1", emp, "{이름} 조사", grants=["@web-found"])], "edges": []}
    r = run(api, save(api, office, body), 이름="https://b.example.com/a 를 봐줘")
    api.wait(lambda: len(detail(api, r["id"])["tasks"]) == 1, "the step's task")
    task = detail(api, r["id"])["tasks"][0]
    api.wait_running(task["id"])
    api.wait(lambda: any("Read: README" in s for s in api.logs(task["id"])), "its output")
    assert read(api, task["id"], PAGE).result(timeout=5).allow
    assert read(api, task["id"], "https://b.example.com/a").result(timeout=5).allow  # the owner filled it in
    assert "" not in api.logs(task["id"]) and whole is api.runner.outcome


def test_one_press_gives_a_reading_bundle_to_every_step_and_the_rest_of_the_run(api: Api):
    api.runner.hold = True
    office = api.office()
    a1, a2 = api.hire(office["id"], "토리"), api.hire(office["id"], "하나")
    full = [f"Bash(npm run t{i})" for i in range(MAX_GRANTS)]
    body = {
        "title": "글",
        "nodes": [node("n1", a1, "{이름} 조사"), node("n2", a2, "쓰기"), node("n3", a2, "검토", grants=full)],
        "edges": [{"source": "n1", "target": "n2"}, {"source": "n2", "target": "n3"}],
    }
    wf = save(api, office, body)
    r = run(api, wf, 이름="a")
    api.wait(lambda: len(detail(api, r["id"])["tasks"]) == 1, "the first step")
    task = detail(api, r["id"])["tasks"][0]
    api.wait_running(task["id"])
    held = read(api, task["id"], "https://www.fsc.go.kr/a")
    [a] = wait_pending(api, office["id"])
    assert a["step"]["offer"]["grant"] == "@web-gov" and "unseen" not in a["step"]
    assert decide(api, a, remember_all=True, grant="@web-gov")["note"] == ""
    assert held.result(timeout=5).allow
    want = [["@web-gov"], ["@web-gov"], full]  # a full step keeps what it has
    saved = api.call("GET", f"/api/workflows/{wf['id']}")
    assert [n["grants"] for n in saved["nodes"]] == want and saved["version"] == wf["version"] + 1
    assert [n["grants"] for n in detail(api, r["id"])["run"]["nodes"]] == want
    assert "✅ 허용됨 (1개를 뺀 모든 단계에서 늘 허용: 🏛️ 정부 사이트 읽기)" in api.logs(task["id"])


def test_a_command_can_not_be_given_to_every_step(api: Api):
    office, wf, task = recipe(api)
    ask(api, task["id"], "mkdir a")
    [a] = wait_pending(api, office["id"])
    assert a["step"]["offer"] == {"grant": "@mkdir", "label": "📁 폴더 만들기"}
    assert "모든 단계" in decide(api, a, 400, remember_all=True)["detail"]
    assert api.call("GET", f"/api/workflows/{wf['id']}")["nodes"][0]["grants"] == []


def test_looking_in_the_folder_stops_at_links_that_lead_out(api: Api, tmp_path: Path):
    office, _, task = recipe(api, grants=["@look-files"])
    folder = Path(office["workdir"])
    (folder / "결과물").mkdir()
    (tmp_path / "밖").mkdir()
    (folder / "나감").symlink_to(tmp_path / "밖")
    (folder / "결과물" / "샛길").symlink_to(tmp_path / "밖")
    assert ask(api, task["id"], "ls 결과물").result(timeout=5).allow
    assert ask(api, task["id"], f"ls -R {office['workdir']}").result(timeout=5).allow
    ask(api, task["id"], "ls 나감")
    [a] = wait_pending(api, office["id"])
    assert a["summary"] == "Bash: ls 나감" and a["step"]["offer"] == {"grant": "Bash(ls 나감)"}
    decide(api, a, allow=False)
    ask(api, task["id"], "ls 샛길")  # not here: after `cd 결과물` it would lead out
    assert wait_pending(api, office["id"])[0]["summary"] == "Bash: ls 샛길"


def test_readiness_says_a_found_page_may_still_ask(api: Api):
    office, wf, task = recipe(api)
    for url in (PAGE, "https://www.fsc.go.kr/a"):
        read(api, task["id"], url)
        [a] = wait_pending(api, office["id"])
        decide(api, a)
    finish(api, task)
    [step] = readiness(api, wf)["steps"]
    assert [x["offer"]["grant"] for x in step["asks"]] == ["@web-found", "@web-gov"]
    body = {
        "title": "기록",
        "nodes": [node("n1", {"id": a["employee_id"]}, "{이름} 기록", grants=["@web-found", "@web-gov"])],
        "edges": [],
        "version": wf["version"],
    }
    api.call("PUT", f"/api/workflows/{wf['id']}", json=body)
    seen = readiness(api, wf)
    assert seen["status"] == "ok"
    assert [(x["covered"], x["maybe"]) for x in seen["steps"][0]["asks"]] == [(True, True), (True, False)]


def test_only_what_the_button_named_is_remembered(api: Api):
    """The card offered the site; meanwhile another step's search found the page, so it would offer the bundle."""
    office, wf, task = recipe(api)
    held = read(api, task["id"], PAGE)
    [a] = wait_pending(api, office["id"])
    site = a["step"]["offer"]["grant"]
    assert site == "WebFetch(domain:news.example.com)"
    found(api, task["run_id"], PAGE)
    assert "바뀌었어요" in decide(api, a, 400, remember_step=True, grant="@web-gov")["detail"]
    assert "바뀌었어요" in decide(api, a, 400, remember_all=True, grant=site)["detail"]
    assert len(pending(api, office["id"])) == 1  # nothing was decided
    decide(api, a, remember_step=True, grant=site)
    assert held.result(timeout=5).allow
    assert api.call("GET", f"/api/workflows/{wf['id']}")["nodes"][0]["grants"] == [site]


def test_a_new_run_with_a_deleted_runs_id_gets_none_of_its_pages(api: Api):
    office, wf, task = recipe(api, grants=["@web-found"])
    found(api, task["run_id"], PAGE)
    assert read(api, task["id"], PAGE).result(timeout=5).allow
    looks = api.c.app.state.request_approval.look  # type: ignore[attr-defined]
    key = next(iter(looks.found._runs))
    looks.found._runs[(key[0], "2020-01-01T00:00:00")] = looks.found._runs.pop(key)  # the same id, an older run
    read(api, task["id"], PAGE)
    assert wait_pending(api, office["id"])[0]["step"]["unseen"] is True


def test_every_step_says_so_when_the_asking_step_or_another_has_no_room(api: Api):
    full = [f"Bash(npm run t{i})" for i in range(MAX_GRANTS)]
    office, wf, task = recipe(api, grants=full)
    held = read(api, task["id"], "https://www.fsc.go.kr/a")
    [a] = wait_pending(api, office["id"])
    assert "가득" in decide(api, a, remember_all=True)["note"]
    assert held.result(timeout=5).allow
    assert api.call("GET", f"/api/workflows/{wf['id']}")["nodes"][0]["grants"] == full


def test_every_step_also_lets_another_waiting_step_go(api: Api):
    api.runner.hold = True
    office = api.office()
    a1, a2, a3 = api.hire(office["id"], "토리"), api.hire(office["id"], "하나"), api.hire(office["id"], "두리")
    plan = api.hire(office["id"], "계획", permission_mode="plan")
    body = {
        "title": "글",
        "nodes": [
            node("n0", api.hire(office["id"], "처음"), "{이름}"),
            *(node(n, who, n) for n, who in (("n1", a1), ("n2", a2), ("n3", a3), ("n4", plan))),
        ],
        "edges": [{"source": "n0", "target": n} for n in ("n1", "n2", "n3", "n4")],
    }
    r = run(api, save(api, office, body), 이름="a")
    api.wait(lambda: len(detail(api, r["id"])["tasks"]) == 1, "the first step")
    first = detail(api, r["id"])["tasks"][0]
    api.wait_running(first["id"])
    api.release(first["id"])
    api.wait(lambda: len(detail(api, r["id"])["tasks"]) == 5, "all steps")
    tasks = {t["node_id"]: t for t in detail(api, r["id"])["tasks"]}
    for n in ("n1", "n2", "n3", "n4"):
        api.wait_running(tasks[n]["id"])
    one, two = (read(api, tasks[n]["id"], "https://www.fsc.go.kr/a") for n in ("n1", "n2"))
    other = read(api, tasks["n3"]["id"], PAGE)
    never = read(api, tasks["n4"]["id"], "https://www.fsc.go.kr/a")
    asks = {a["step"]["node"]: a for a in wait_pending(api, office["id"], 4)}
    assert asks["n4"]["step"]["offer"] is None  # plan takes no grants
    decide(api, asks["n4"], 400, remember_all=True)
    decide(api, asks["n1"], remember_all=True)
    assert one.result(timeout=5).allow and two.result(timeout=5).allow
    assert {a["step"]["node"] for a in pending(api, office["id"])} == {"n3", "n4"}  # not covered / no grants
    assert not other.done() and not never.done()


def test_an_address_too_long_to_keep_is_still_marked_unseen(api: Api):
    office, _, task = recipe(api, grants=["@web-found", "@web-gov"])
    read(api, task["id"], "https://www.fsc.go.kr/?d=" + "x" * 5000)
    assert wait_pending(api, office["id"])[0]["step"]["unseen"] is True


def test_only_a_recipe_steps_helpers_are_listened_to(api: Api):
    office, _, task = recipe(api, grants=["@web-found"])
    step = next(r for r in api.runner.requests if r.task_id == task["id"])
    assert step.note_searches is True
    plain = api.order(api.hire(office["id"], "다른 직원")["id"], "그냥 업무")
    api.wait_running(plain["id"])
    assert next(r for r in api.runner.requests if r.task_id == plain["id"]).note_searches is False
