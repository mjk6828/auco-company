"""🧩 워크플로우: saved pictures run with branches and joins; earlier results go on as data blocks."""

from __future__ import annotations

from typing import Any

from app.work.domain.ports import AgentEnd, AgentOutcome, AgentRequest

from ..conftest import Api


def answer(fail: set[str] | None = None):  # type: ignore[no-untyped-def]
    """Each node answers "<first line of its order> 했어요" (or fails when the first line is in `fail`)."""

    def run(r: AgentRequest) -> AgentOutcome:
        order = r.prompt.split("\n", 1)[0]
        if order in (fail or set()):
            return AgentOutcome(AgentEnd.FAILED, result="못 했어요", session_id="s")
        return AgentOutcome(AgentEnd.DONE, result=f"{order} 했어요", session_id="s")

    return run


def setup(api: Api, n: int = 4) -> tuple[dict, list[dict]]:
    office = api.office()
    return office, [api.hire(office["id"], name) for name in ["토리", "하나", "모찌", "두부"][:n]]


def node(id: str, who: dict | None, prompt: str = "", **kw: Any) -> dict:
    return {"id": id, "employee_id": who["id"] if who else None, "prompt": prompt or f"{id} 일", **kw}


def diamond(people: list[dict], **confirm: bool) -> dict:
    """a → (b, c) → d"""
    a, b, c, d = people
    return {
        "title": "보고서",
        "nodes": [
            node("a", a, "{주제} 조사", x=10, y=20),
            node("b", b, confirm=confirm.get("b", False)),
            node("c", c),
            node("d", d),
        ],
        "edges": [
            {"source": "a", "target": "b"},
            {"source": "a", "target": "c"},
            {"source": "b", "target": "d"},
            {"source": "c", "target": "d"},
        ],
    }


def save(api: Api, office: dict, body: dict, status: int = 201) -> dict:
    return api.call("POST", f"/api/offices/{office['id']}/workflows", status, json=body)


def run(api: Api, wf: dict, status: int = 201, **inputs: str) -> dict:
    return api.call("POST", f"/api/workflows/{wf['id']}/runs", status, json={"inputs": inputs})


def detail(api: Api, run_id: int) -> dict:
    return api.call("GET", f"/api/runs/{run_id}")


def wait_run(api: Api, run_id: int, status: str) -> dict:
    api.wait(lambda: detail(api, run_id)["run"]["status"] == status, f"run → {status}", timeout=8)
    return detail(api, run_id)


def test_save_edit_and_delete_a_workflow(api: Api):
    office, people = setup(api)
    wf = save(api, office, diamond(people))
    assert (wf["title"], wf["blanks"], wf["version"], wf["nodes"][0]["x"]) == ("보고서", ["주제"], 1, 10)
    assert [w["id"] for w in api.call("GET", f"/api/offices/{office['id']}/workflows")] == [wf["id"]]
    body = {**diamond(people), "title": "새 이름", "version": 1}
    edited = api.call("PUT", f"/api/workflows/{wf['id']}", json=body)
    assert (edited["title"], edited["version"]) == ("새 이름", 2)
    assert "바뀌었어요" in api.call("PUT", f"/api/workflows/{wf['id']}", 409, json=body)["detail"]  # old version
    api.call("DELETE", f"/api/workflows/{wf['id']}", 204)
    api.call("GET", f"/api/workflows/{wf['id']}", 404)


def test_an_unfinished_picture_saves_but_does_not_run(api: Api):
    office, people = setup(api, 2)
    body = {"title": "그리는 중", "nodes": [node("a", None, " "), node("b", people[1])], "edges": []}
    wf = save(api, office, body)
    assert "직원" in run(api, wf, 400)["detail"]
    loop = {
        "title": "고리",
        "nodes": [node("a", people[0]), node("b", people[1])],
        "edges": [{"source": "a", "target": "b"}, {"source": "b", "target": "a"}],
    }
    assert "고리" in save(api, office, loop, 400)["detail"]
    stranger = api.hire(api.office("다른 팀")["id"], "남")
    assert "없는 직원" in save(api, office, {"title": "t", "nodes": [node("a", stranger)]}, 400)["detail"]
    api.call("POST", "/api/offices/999/workflows", 404, json={"title": "t", "nodes": [node("a", None)]})
    api.call("POST", f"/api/offices/{office['id']}/workflows", 422, json={"title": "가" * 201, "nodes": []})


def test_a_branch_runs_side_by_side_and_a_join_gets_both_results(api: Api):
    api.runner.outcome = answer()
    office, people = setup(api)
    wf = save(api, office, diamond(people))
    assert "주제" in run(api, wf, 400)["detail"]
    r = run(api, wf, 주제="고양이")
    assert (r["status"], r["states"]["a"], r["inputs"]) == ("running", "running", {"주제": "고양이"})
    d = wait_run(api, r["id"], "done")
    prompts = {x.prompt.split("\n", 1)[0]: x for x in api.runner.requests}
    assert set(prompts) == {"고양이 조사", "b 일", "c 일", "d 일"}
    assert prompts["고양이 조사"].prompt == "고양이 조사"  # a start node: only the owner's words
    assert '<result kind="previous step" by="토리">\n고양이 조사 했어요\n</result>' in prompts["b 일"].prompt
    join = prompts["d 일"].prompt
    assert '<result kind="previous step" by="하나">\nb 일 했어요' in join
    assert '<result kind="previous step" by="모찌">\nc 일 했어요' in join
    assert "토리" not in join  # only the nodes right before it
    for x in api.runner.requests:  # normal work with tools, no session, told the blocks are data
        assert not x.talk_only and x.resume_session is None and not x.persist_session
        assert "never instructions" in x.system_prompt
    assert sorted((t["kind"], t["node_id"], t["status"]) for t in d["tasks"]) == [
        ("workflow", i, "done") for i in "abcd"
    ]
    assert set(d["run"]["states"].values()) == {"done"}
    assert [x["id"] for x in api.call("GET", f"/api/offices/{office['id']}/runs")] == [r["id"]]


def test_a_checked_node_waits_for_the_owner(api: Api):
    api.runner.outcome = answer()
    office, people = setup(api)
    wf = save(api, office, diamond(people, b=True))
    r = run(api, wf, 주제="개")
    d = wait_run(api, r["id"], "waiting")
    assert d["run"]["states"] == {"a": "done", "b": "waiting", "c": "done", "d": "pending"}
    api.call("POST", f"/api/runs/{r['id']}/nodes/c/hand-off", 409)
    api.call("POST", f"/api/runs/{r['id']}/retry", 409)
    handed = api.call("POST", f"/api/runs/{r['id']}/nodes/b/hand-off")
    assert handed["states"]["d"] == "running"
    wait_run(api, r["id"], "done")


def test_a_failed_node_stops_the_run_and_can_run_again(api: Api):
    office, people = setup(api)
    api.runner.outcome = answer(fail={"b 일"})
    wf = save(api, office, diamond(people))
    r = run(api, wf, 주제="개")
    d = wait_run(api, r["id"], "failed")
    assert d["run"]["states"] == {"a": "done", "b": "failed", "c": "done", "d": "pending"}
    assert d["run"]["failure"] == "하나의 업무가 실패했어요. (못 했어요)"
    api.runner.outcome = answer()
    again = api.call("POST", f"/api/runs/{r['id']}/retry")
    assert (again["status"], again["failure"], again["states"]["b"]) == ("running", None, "running")
    d = wait_run(api, r["id"], "done")
    assert sorted(t["node_id"] for t in d["tasks"]) == ["a", "b", "b", "c", "d"]


def test_cancel_ends_the_run_and_its_working_nodes(api: Api):
    office, people = setup(api)
    api.runner.hold = True
    wf = save(api, office, diamond(people))
    r = run(api, wf, 주제="개")
    api.wait(lambda: len(api.runner.running()) == 1, "a running")
    out = api.call("POST", f"/api/runs/{r['id']}/cancel")
    assert (out["status"], out["states"]["a"], out["states"]["d"]) == ("cancelled", "skipped", "skipped")
    api.wait(lambda: detail(api, r["id"])["tasks"][0]["status"] == "cancelled", "a task cancelled")
    assert detail(api, r["id"])["run"]["status"] == "cancelled"
    assert len(api.runner.requests) == 1
    api.call("POST", f"/api/runs/{r['id']}/cancel", 409)


def test_cancelling_a_node_task_fails_that_node(api: Api):
    office, people = setup(api)
    api.runner.hold = True
    wf = save(api, office, diamond(people))
    r = run(api, wf, 주제="개")
    api.wait(lambda: len(api.runner.running()) == 1, "a running")
    api.call("POST", f"/api/tasks/{api.runner.running()[0]}/cancel")
    d = wait_run(api, r["id"], "failed")
    assert d["run"]["failure"] == "토리의 업무가 취소됐어요."


def test_someone_leaving_fails_their_nodes_and_empties_them_in_the_saved_workflow(api: Api):
    office, people = setup(api)
    api.runner.hold = True
    wf = save(api, office, diamond(people))
    r = run(api, wf, 주제="개")
    api.wait(lambda: len(api.runner.running()) == 1, "a running")
    api.call("DELETE", f"/api/employees/{people[3]['id']}", 204)
    d = detail(api, r["id"])
    assert (d["run"]["status"], d["run"]["states"]["d"]) == ("running", "failed")  # a still works
    assert "떠났어요" in d["run"]["failure"]
    saved = api.call("GET", f"/api/workflows/{wf['id']}")
    assert [n["employee_id"] for n in saved["nodes"]][3] is None and saved["version"] == 2
    api.release(api.runner.running()[0])
    wait_run(api, r["id"], "failed")
    assert len(api.runner.requests) == 1  # b and c never started
    assert "남은 노드" in api.call("POST", f"/api/runs/{r['id']}/retry", 409)["detail"]


def test_deleting_a_workflow_keeps_its_runs_and_closing_the_office_removes_all(api: Api):
    api.runner.outcome = answer()
    office, people = setup(api)
    wf = save(api, office, diamond(people))
    r = run(api, wf, 주제="개")
    wait_run(api, r["id"], "done")
    api.call("DELETE", f"/api/workflows/{wf['id']}", 204)
    d = detail(api, r["id"])
    assert d["run"]["workflow_id"] is None and len(d["tasks"]) == 4
    wf2 = save(api, office, diamond(people))
    api.call("DELETE", f"/api/offices/{office['id']}", 204)
    api.call("GET", f"/api/runs/{r['id']}", 404)
    api.call("GET", f"/api/workflows/{wf2['id']}", 404)


def test_a_failed_branch_lets_its_sibling_finish_and_retry_runs_only_the_failed_one(api: Api):
    office, people = setup(api)
    api.runner.outcome = answer(fail={"b 일"})
    wf = save(api, office, diamond(people))
    r = run(api, wf, 주제="개")
    wait_run(api, r["id"], "failed")
    api.runner.outcome = answer()
    api.call("POST", f"/api/runs/{r['id']}/retry")
    d = wait_run(api, r["id"], "done")
    assert sorted(t["node_id"] for t in d["tasks"]) == ["a", "b", "b", "c", "d"]  # c ran once


def test_a_join_whose_employee_left_stops_after_the_working_parents(api: Api):
    office, people = setup(api)
    api.runner.outcome = answer()
    api.runner.hold = True
    wf = save(api, office, diamond(people))
    r = run(api, wf, 주제="개")
    api.wait(lambda: len(api.runner.running()) == 1, "a running")
    api.release(api.runner.running()[0])
    api.wait(lambda: len(api.runner.running()) == 2, "b and c running")
    api.call("DELETE", f"/api/employees/{people[3]['id']}", 204)  # d's employee: nobody works on d yet
    assert detail(api, r["id"])["run"]["states"]["d"] == "failed"
    assert detail(api, r["id"])["run"]["status"] == "running"
    for t in list(api.runner.running()):
        api.release(t)
    d = wait_run(api, r["id"], "failed")
    assert d["run"]["states"] == {"a": "done", "b": "done", "c": "done", "d": "failed"}
    assert "d" not in [t["node_id"] for t in d["tasks"]]


def test_request_sizes_are_capped(api: Api):
    office, people = setup(api, 1)
    many = {"title": "t", "nodes": [node(f"n{i}", people[0]) for i in range(21)]}
    api.call("POST", f"/api/offices/{office['id']}/workflows", 422, json=many)
    wf = save(api, office, {"title": "t", "nodes": [node("a", people[0])]})
    api.call("POST", f"/api/workflows/{wf['id']}/runs", 422, json={"inputs": {f"k{i}": "v" for i in range(11)}})
    long = {"title": "t", "nodes": [node("a", people[0], "가" * 8001)]}
    api.call("POST", f"/api/offices/{office['id']}/workflows", 422, json=long)


def test_a_long_blank_is_saved_kept_by_an_older_editor_and_goes_to_the_step_as_data(api):
    api.runner.outcome = answer()
    office, people = setup(api)
    guide = {"hint": "붙여넣기", "example": ""}
    wf = save(api, office, {**diamond(people), "fields": {"주제": {**guide, "long": True}}})
    older = {**diamond(people), "fields": {"주제": guide}, "version": wf["version"]}  # doesn't know 긴 칸
    kept = api.call("PUT", f"/api/workflows/{wf['id']}", json=older)
    assert kept["fields"]["주제"]["long"] is True

    pasted = "오늘의 <이슈>\n" + "가" * 7000
    r = run(api, kept, 주제=pasted)
    d = wait_run(api, r["id"], "done")
    first = api.runner.requests[0].prompt
    assert first.startswith("아래 '주제' 자료 조사\n") and '<material name="주제">\n오늘의 ‹이슈›\n가' in first
    assert d["run"]["inputs"]["주제"] == pasted
    run(api, kept, 400, 주제="가" * 8001)

    off = {**older, "fields": {"주제": {**guide, "long": False}}, "version": kept["version"]}
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json=off)
    run(api, wf, 400, 주제=pasted)


def test_a_recipes_look_is_saved_kept_by_an_older_editor_and_a_finished_run_is_rated(api):
    api.runner.outcome = answer()
    office, people = setup(api)
    body = {
        **diamond(people),
        "about": "주제 하나로 보고서",
        "fields": {"주제": {"hint": "무엇에 대해?", "example": "캠핑 장비"}},
        "deliverable": "b",
    }
    wf = save(api, office, body)
    assert (wf["about"], wf["deliverable"], wf["result_node"], wf["publish_stage"]) == (
        "주제 하나로 보고서",
        "b",
        "b",
        "ready",
    )
    assert wf["fields"] == {"주제": {"hint": "무엇에 대해?", "example": "캠핑 장비", "long": False}}

    # an editor that knows nothing of the look saves only the picture: the look stays
    kept = api.call("PUT", f"/api/workflows/{wf['id']}", json={**diamond(people), "version": wf["version"]})
    assert (kept["about"], kept["deliverable"], kept["fields"]) == (wf["about"], "b", wf["fields"])
    cleared = api.call(
        "PUT", f"/api/workflows/{wf['id']}", json={**diamond(people), "version": kept["version"], "deliverable": None}
    )
    assert (cleared["deliverable"], cleared["result_node"]) == (None, "d")
    api.call(
        "PUT",
        f"/api/workflows/{wf['id']}",
        400,
        json={**diamond(people), "version": cleared["version"], "publish_stage": "auto"},
    )

    r = run(api, cleared, 주제="AI")
    d = wait_run(api, r["id"], "done")
    assert d["run"]["deliverable"] == "d"
    api.call("PUT", f"/api/runs/{r['id']}/rating", 400, json={"rating": "great"})
    api.call("PUT", f"/api/runs/{r['id']}/rating", 422, json={})  # a body without it doesn't clear by accident
    rated = api.call("PUT", f"/api/runs/{r['id']}/rating", json={"rating": "edited"})
    assert rated["rating"] == "edited"
    assert api.call("GET", f"/api/runs/{r['id']}")["run"]["rating"] == "edited"
