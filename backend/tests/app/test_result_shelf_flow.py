"""🎁 결과물 보관함: finished results by title. Docs: docs/specs/2026-12-25-result-shelf.md"""

from __future__ import annotations

from typing import Any

from app.work.application import workflows as cases
from app.work.domain.ports import AgentEnd, AgentOutcome, AgentRequest

from ..conftest import Api
from .test_workflow_flow import detail, node, run, save


def writes(api: Api, results: dict[str, str]) -> None:
    """A step whose order starts with a key answers with its text."""

    def outcome(r: AgentRequest) -> AgentOutcome:
        order = r.prompt.split("\n", 1)[0]
        return AgentOutcome(AgentEnd.DONE, result=results.get(order, order), session_id="s")

    api.runner.outcome = outcome


def shelf(api: Api, office: dict, status: int = 200, **params: Any) -> dict:
    return api.call("GET", f"/api/offices/{office['id']}/results", status, params=params)


def recipe(api: Api, office: dict, title: str = "블로그 글") -> dict:
    who = api.hire(office["id"])
    nodes = [node("a", who, "{주제}"), node("b", who, "검토")]
    body = {"title": title, "nodes": nodes, "edges": [{"source": "a", "target": "b"}], "deliverable": "a"}
    return save(api, office, body)


def make(api: Api, wf: dict, topic: str) -> int:
    r = run(api, wf, 주제=topic)
    api.wait(lambda: detail(api, r["id"])["run"]["status"] == "done", "run done")
    return r["id"]


def test_finished_results_are_listed_by_their_title_newest_first(api: Api):
    writes(api, {"캠핑": "다 썼어요.\n## 제목\n캠핑 준비물\n## 본문\n글", "낚시": "# 낚시 첫걸음\n글", "빈 글": " "})
    office, other = api.office(), api.office("다른 팀")
    wf = recipe(api, office)
    first, second, _ = make(api, wf, "캠핑"), make(api, wf, "낚시"), make(api, wf, "빈 글")
    api.call("PUT", f"/api/runs/{first}/rating", json={"rating": "used"})
    page = shelf(api, office)
    assert [(i["run_id"], i["title"], i["rating"]) for i in page["items"]] == [
        (second, "낚시 첫걸음", None),
        (first, "캠핑 준비물", "used"),
    ]
    assert page["next"] is None
    one = page["items"][1]
    assert (one["recipe"], one["workflow_id"], one["scheduled"]) == ("블로그 글", wf["id"], False)
    assert one["created_at"].endswith("Z") and "result" not in one
    assert [i["run_id"] for i in shelf(api, office, q="캠핑 블로그")["items"]] == [first]
    assert shelf(api, office, q="없는 말")["items"] == []
    assert shelf(api, other)["items"] == []
    api.call("DELETE", f"/api/workflows/{wf['id']}", 204)
    assert [i["workflow_id"] for i in shelf(api, office)["items"]] == [None, None]  # the results stay


def test_a_run_that_did_not_finish_is_not_on_the_shelf(api: Api):
    api.runner.hold = True
    office = api.office()
    r = run(api, recipe(api, office), 주제="캠핑")
    assert shelf(api, office)["items"] == []
    api.call("POST", f"/api/runs/{r['id']}/cancel")
    assert shelf(api, office)["items"] == []


def test_pages_follow_each_other_and_a_search_looks_past_the_first_ones(api: Api, monkeypatch):  # type: ignore[no-untyped-def]
    monkeypatch.setattr(cases, "RESULTS_SHOWN", 2)
    monkeypatch.setattr(cases, "RESULTS_READ", 2)
    writes(api, {})
    office = api.office()
    wf = recipe(api, office)
    ids = [make(api, wf, t) for t in ("캠핑 하나", "낚시", "캠핑 둘", "등산", "수영")]

    def walk(**params: Any) -> list[list[int]]:
        pages, before = [], None
        while True:
            page = shelf(api, office, **params, **({"before": before} if before else {}))
            pages.append([i["run_id"] for i in page["items"]])
            before = page["next"]
            if before is None:
                return pages

    assert walk() == [[ids[4], ids[3]], [ids[2], ids[1]], [ids[0]]]
    assert walk(q="캠핑") == [[ids[2], ids[0]]]  # exactly a full page: nothing follows


def test_strange_requests_are_refused(api: Api):
    office = api.office()
    for bad in ({"q": "가" * 101}, {"before": 0}, {"before": "x"}, {"before": 2**60}):
        shelf(api, office, 422, **bad)
