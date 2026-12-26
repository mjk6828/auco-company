"""✏️ 글 고치기: the owner's version of a finished run's 결과물. Docs: docs/specs/2026-12-26-naver-draft.md"""

from __future__ import annotations

from typing import Any, Optional

import pytest

from app.work.domain.events import ResultEdited, RunChanged
from app.work.domain.result_edit import MAX_EDIT

from ..conftest import Api
from .test_result_shelf_flow import make, recipe, shelf, writes
from .test_workflow_flow import detail, run

POST = "## 제목\n캠핑 준비물\n## 본문\n글"


@pytest.fixture
def made(api: Api) -> tuple[dict, int]:
    writes(api, {"캠핑": POST})
    office = api.office()
    return office, make(api, recipe(api, office), "캠핑")


def edit(api: Api, r: int, text: Optional[str], base: Optional[str] = None, status: int = 200) -> Any:
    return api.call("PUT", f"/api/runs/{r}/edit", status, json={"text": text, "base": base})


def test_the_owners_version_is_kept_beside_the_original(api: Api, made: tuple[dict, int]):
    office, r = made
    assert detail(api, r)["edited"] is None
    mine = POST.replace("준비물", "짐 싸기")
    first = edit(api, r, mine.replace("\n", "\r\n"))["edited"]
    now = detail(api, r)
    assert now["edited"] == first and first["text"] == mine and first["edited_at"].endswith("Z")
    assert POST in [t["result"] for t in now["tasks"]]  # the employee's own words stay
    assert [i["title"] for i in shelf(api, office)["items"]] == ["캠핑 짐 싸기"]
    assert len(shelf(api, office, q="짐 싸기")["items"]) == 1
    second = edit(api, r, mine + "!", first["edited_at"])["edited"]
    assert edit(api, r, None, second["edited_at"]) == {"edited": None}  # ↩ 되돌리기
    assert detail(api, r)["edited"] is None
    assert [i["title"] for i in shelf(api, office)["items"]] == ["캠핑 준비물"]


def test_two_windows_do_not_undo_each_other(api: Api, made: tuple[dict, int]):
    _, r = made
    first = edit(api, r, "하나")["edited"]
    assert "다른 창" in edit(api, r, "둘", None, 409)["detail"]
    edit(api, r, None, None, 409)
    edit(api, r, "둘", first["edited_at"])
    edit(api, r, "셋", first["edited_at"], 409)
    assert detail(api, r)["edited"]["text"] == "둘"


def test_the_same_text_as_the_original_is_no_edit(api: Api, made: tuple[dict, int]):
    _, r = made
    first = edit(api, r, "하나")["edited"]
    assert edit(api, r, POST, first["edited_at"]) == {"edited": None}


def test_asking_again_after_a_lost_answer_is_no_conflict(api: Api, made: tuple[dict, int]):
    _, r = made
    first = edit(api, r, "하나")
    assert edit(api, r, "하나", None) == first  # the first answer never arrived
    base = first["edited"]["edited_at"]
    assert edit(api, r, None, base) == edit(api, r, None, base) == {"edited": None}


def test_other_windows_hear_of_it_but_automatic_publishing_does_not(api: Api, made: tuple[dict, int]):
    office, r = made
    heard: list[str] = []
    bus = api.c.app.state.auto_publish.bus  # type: ignore[attr-defined]

    async def saw(ev: object) -> None:
        heard.append(type(ev).__name__)

    for kind in (RunChanged, ResultEdited):
        bus.subscribe(kind, saw)
    with api.c.websocket_connect("/ws") as ws:
        edit(api, r, "하나")
        while (m := ws.receive_json()).get("type") != "run":
            pass
        assert m["run"]["id"] == r and "하나" not in str(m)
    assert heard == ["ResultEdited"]


def test_what_cannot_be_saved(api: Api, made: tuple[dict, int]):
    _, r = made
    assert "비어" in edit(api, r, " \n ", None, 400)["detail"]
    assert "30,000" in edit(api, r, "가" * (MAX_EDIT + 1), None, 400)["detail"]
    edit(api, r, "가" * MAX_EDIT)
    api.call("PUT", f"/api/runs/{r}/edit", 422, json={"text": "글"})  # without `base` nobody knows what it replaces
    lone = api.c.put(f"/api/runs/{r}/edit", content=b'{"text": "\\ud800", "base": null}')
    assert lone.status_code == 422
    edit(api, 9999, "글", None, 404)


def test_only_a_finished_run_with_a_result(api: Api):
    writes(api, {"빈 글": " "})
    office = api.office()
    wf = recipe(api, office)
    edit(api, make(api, wf, "빈 글"), "글", None, 400)
    api.runner.hold = True
    edit(api, run(api, wf, 주제="낚시")["id"], "글", None, 409)


def test_no_prompt_reads_the_edit_and_closing_the_office_removes_it(api: Api, made: tuple[dict, int]):
    office, r = made
    edit(api, r, "비밀 문장")
    make(api, api.call("GET", f"/api/offices/{office['id']}/workflows")[0], "캠핑")
    assert not any("비밀 문장" in q.prompt for q in api.runner.requests)
    api.call("DELETE", f"/api/offices/{office['id']}", 204)
    office = api.office()
    again = make(api, recipe(api, office), "캠핑")
    assert again == r and detail(api, again)["edited"] is None  # the number is used again, without the old edit
