"""🔀 갈림길 in a real run: the app picks among the drawn paths (talk-only, no tools), ↩ 다시 sends work back with the
review as feedback, the paths not taken are 안 감, and the owner picks when the app can't."""

from __future__ import annotations

import json
from collections.abc import Callable

from app.work.domain.ports import AgentEnd, AgentOutcome, AgentRequest

from ..conftest import Api
from ..fakes import FakeRunner
from .test_workflow_flow import detail, node, run, save, setup, wait_run

Pick = Callable[[AgentRequest], str]


def answers(picks: list[str] | None = None, crash: bool = False) -> Callable[[AgentRequest], AgentOutcome]:
    """Work: "<first line of the order> 했어요". Path picks: the next of `picks` (a JSON answer), or a crash."""
    left = list(picks or [])

    def run_(r: AgentRequest) -> AgentOutcome:
        if r.json_schema:
            if crash or not left:
                return AgentOutcome(AgentEnd.CRASHED, error="boom")
            return AgentOutcome(AgentEnd.DONE, result=left.pop(0))
        return AgentOutcome(AgentEnd.DONE, result=f"{r.prompt.split(chr(10), 1)[0]} 했어요", session_id="s")

    return run_


def pick(choice: int, reason: str = "") -> str:
    return json.dumps({"choice": choice, "reason": reason}, ensure_ascii=False)


def picks(runner: FakeRunner) -> list[AgentRequest]:
    return [r for r in runner.requests if r.json_schema]


def review_loop(people: list[dict]) -> dict:
    """a 토리 writes → b 하나 reviews; ↩ to a "고칠 점이 있으면", else → c 모찌 finishes."""
    t, h, m = people[:3]
    return {
        "title": "검토 레시피",
        "nodes": [node("a", t, "초안 쓰기"), node("b", h, "검토하기"), node("c", m, "마무리")],
        "edges": [
            {"source": "a", "target": "b"},
            {"source": "b", "target": "a", "when": "고칠 점이 있으면", "again": True},
            {"source": "b", "target": "c", "otherwise": True},
        ],
        "result_format": "blog",
    }


def test_a_review_goes_back_once_with_feedback_then_on(api: Api, runner: FakeRunner):
    office, people = setup(api, 3)
    wf = save(api, office, review_loop(people))
    assert wf["result_format"] == "blog"
    assert wf["edges"][1] == {
        "source": "b",
        "target": "a",
        "when": "고칠 점이 있으면",
        "otherwise": False,
        "again": True,
    }
    assert wf["edges"][2]["otherwise"] and wf["result_node"] == "c"  # ↩ doesn't make b the last step
    runner.outcome = answers([pick(1, "수치 확인이 필요해요"), pick(0, "고칠 점이 없어요")])
    r = run(api, wf)
    d = wait_run(api, r["id"], "done")
    rv = d["run"]
    assert rv["rounds"] == {"b>a": 1} and rv["choosing"] == []
    assert [(c["target"], c["again"], c["by"], c["reason"]) for c in rv["choices"]] == [
        ("a", True, "app", "수치 확인이 필요해요"),
        ("c", False, "app", "고칠 점이 없어요"),  # 0 with a 그 밖에 path: that one
    ]
    work = [x for x in runner.requests if not x.json_schema]
    orders = [x.prompt.split("\n", 1)[0] for x in work]
    assert orders == ["초안 쓰기", "검토하기", "초안 쓰기", "검토하기", "마무리"]
    again = work[2].prompt
    assert '<result kind="feedback" by="하나">\n검토하기 했어요\n</result>' in again
    assert "반영해 고쳐 주세요" in again and "feedback" not in work[0].prompt
    asked = picks(runner)
    assert len(asked) == 2
    for x in asked:  # talk-only, no tools or session, never in the office folder, the result as a data block
        assert x.talk_only and not x.persist_session and x.resume_session is None
        assert x.workdir != office["workdir"]
        assert json.loads(x.json_schema or "")["properties"]["choice"]["enum"] == [0, 1]
        assert '<result kind="step result" by="하나">' in x.prompt and "goes to: 토리 (back to redo)" in x.prompt
    assert sorted((t["node_id"], t["status"]) for t in d["tasks"] if t["node_id"]) == [
        ("a", "done"),
        ("a", "done"),
        ("b", "done"),
        ("b", "done"),
        ("c", "done"),
    ]


def test_a_forward_branch_passes_the_other_side_and_finishes(api: Api, runner: FakeRunner):
    office, people = setup(api, 4)
    t, h, m, d = people
    body = {
        "title": "갈래",
        "nodes": [node("a", t, "길이 재기"), node("b", h, "짧은 글"), node("c", m, "긴 글"), node("d", d, "모으기")],
        "edges": [
            {"source": "a", "target": "b", "when": "짧으면"},
            {"source": "a", "target": "c", "otherwise": True},
            {"source": "b", "target": "d"},
            {"source": "c", "target": "d"},
        ],
    }
    wf = save(api, office, body)
    runner.outcome = answers([pick(1, "짧아요")])
    r = run(api, wf)
    rv = wait_run(api, r["id"], "done")["run"]
    assert rv["states"] == {"a": "done", "b": "done", "c": "passed", "d": "done"}
    assert [x.prompt.split("\n", 1)[0] for x in runner.requests if not x.json_schema] == [
        "길이 재기",
        "짧은 글",
        "모으기",
    ]


def test_when_the_app_cant_pick_the_owner_does(api: Api, runner: FakeRunner):
    office, people = setup(api, 3)
    t, h, m = people
    body = {
        "title": "고르기",
        "nodes": [node("a", t, "살펴보기"), node("b", h, "고치기"), node("c", m, "올리기")],
        "edges": [
            {"source": "a", "target": "b", "when": "문제가 있으면"},
            {"source": "a", "target": "c", "when": "문제가 없으면"},
        ],
    }
    wf = save(api, office, body)
    runner.outcome = answers(crash=True)
    r = run(api, wf)
    rv = wait_run(api, r["id"], "waiting")["run"]
    [waiting] = rv["choosing"]
    assert (waiting["node"], waiting["by"], waiting["can_go_on"]) == ("a", "owner", False)
    assert [(p["target"], p["when"]) for p in waiting["paths"]] == [("b", "문제가 있으면"), ("c", "문제가 없으면")]
    assert rv["states"]["a"] == "pick"
    base = f"/api/runs/{r['id']}/paths"
    assert api.call("POST", f"{base}/a", 400, json={"target": "a"})["detail"]
    api.call("POST", f"{base}/a", 400, json={"source": "b", "target": "c"})
    api.call("POST", f"{base}/a", 400, json={"target": None})  # it has forward paths: pick one
    api.call("POST", f"{base}/b", 409, json={"target": "c"})  # not waiting for a pick
    api.call("POST", "/api/runs/999/paths/a", 404, json={"target": "c"})
    picked = api.call("POST", f"{base}/a", json={"source": "a", "target": "c"})
    assert picked["states"]["b"] == "passed" and picked["choices"][-1]["by"] == "owner"
    wait_run(api, r["id"], "done")
    api.call("POST", f"{base}/a", 409, json={"target": "c"})  # picked already


def test_a_bad_answer_or_none_without_otherwise_also_goes_to_the_owner(api: Api, runner: FakeRunner):
    office, people = setup(api, 3)
    t, h, m = people
    body = {
        "title": "고르기",
        "nodes": [node("a", t, "살펴보기"), node("b", h, "고치기"), node("c", m, "올리기")],
        "edges": [
            {"source": "a", "target": "b", "when": "문제가 있으면"},
            {"source": "a", "target": "c", "when": "문제가 없으면"},
        ],
    }
    wf = save(api, office, body)
    runner.outcome = answers(['{"choice": 7, "reason": "x"}', pick(0, "모르겠어요")])
    first = run(api, wf)
    assert wait_run(api, first["id"], "waiting")["run"]["choosing"][0]["by"] == "owner"
    second = run(api, wf)
    assert wait_run(api, second["id"], "waiting")["run"]["choices"] == []


def test_conditions_are_checked_on_save(api: Api):
    office, people = setup(api, 2)
    t, h = people
    nodes = [node("a", t), node("b", h)]
    bad = [
        [{"source": "a", "target": "b"}, {"source": "b", "target": "a"}],  # a loop without ↩
        [{"source": "a", "target": "b"}, {"source": "b", "target": "a", "again": True}],  # ↩ with no condition
        [{"source": "a", "target": "b", "when": "가" * 61}],
    ]
    for edges in bad:
        save(api, office, {"title": "t", "nodes": nodes, "edges": edges}, 400)
    assert "결과물 모양" in save(api, office, {"title": "t", "nodes": nodes, "result_format": "pdf"}, 400)["detail"]
    wf = save(api, office, {"title": "t", "nodes": nodes})
    assert wf["result_format"] == "plain"
    body = {"title": "t", "nodes": nodes, "version": wf["version"], "result_format": "youtube"}
    assert api.call("PUT", f"/api/workflows/{wf['id']}", json=body)["result_format"] == "youtube"
    body = {"title": "t", "nodes": nodes, "version": wf["version"] + 1}  # left out: unchanged
    assert api.call("PUT", f"/api/workflows/{wf['id']}", json=body)["result_format"] == "youtube"


def test_the_owner_can_pick_the_otherwise_path_of_a_review(api: Api, runner: FakeRunner):
    office, people = setup(api, 3)
    wf = save(api, office, review_loop(people))
    runner.outcome = answers(crash=True)
    r = run(api, wf)
    wait_run(api, r["id"], "waiting")
    rv = detail(api, r["id"])["run"]
    assert rv["choosing"][0]["can_go_on"] is False and len(rv["choosing"][0]["paths"]) == 2
    done = api.call("POST", f"/api/runs/{r['id']}/paths/b", json={"target": "c"})
    assert done["states"]["b"] == "done"
    wait_run(api, r["id"], "done")


def test_a_join_hears_only_the_side_that_was_taken(api: Api, runner: FakeRunner):
    office, people = setup(api, 4)
    t, h, m, d = people
    body = {
        "title": "갈래",
        "nodes": [node("a", t, "길이 재기"), node("b", h, "짧은 글"), node("c", m, "긴 글"), node("d", d, "모으기")],
        "edges": [
            {"source": "a", "target": "b", "when": "짧으면"},
            {"source": "a", "target": "c", "otherwise": True},
            {"source": "b", "target": "d"},
            {"source": "c", "target": "d"},
        ],
        "deliverable": "c",
    }
    wf = save(api, office, body)
    runner.outcome = answers([pick(1, "짧아요")])
    rv = wait_run(api, run(api, wf)["id"], "done")["run"]
    assert rv["deliverable"] == "d"  # c was not taken: the last done step is the 결과물
    join = [x for x in runner.requests if not x.json_schema][-1].prompt
    assert "짧은 글 했어요" in join and "(결과 없음)" not in join and m["name"] not in join
