"""✨ AI로 그리기: a talk-only claude run draws a workflow with the office's employees; checked, never saved."""

from __future__ import annotations

import json
import os

from app.work.domain.ports import AgentEnd, AgentOutcome
from tests.fakes import FakeRunner

from ..conftest import Api
from .test_skill_fetch_flow import _in_background, join_ok
from .test_workflow_flow import setup


def drawing(runner: FakeRunner, raw: str) -> None:
    runner.outcome = lambda r: AgentOutcome(AgentEnd.DONE, result=raw if r.json_schema else "보고")


def good(people: list[dict]) -> str:
    a, b = people[0]["id"], people[1]["id"]
    return json.dumps(
        {
            "title": "소개 글",
            "nodes": [
                {"key": "w", "employee_id": a, "prompt": "{주제} 소개 글을 docs/intro.md에 써 줘", "confirm": False},
                {"key": "r", "employee_id": b, "prompt": "검토해 줘", "confirm": True},
                {"key": "z", "employee_id": 9999, "prompt": "남의 직원", "confirm": False},
            ],
            "edges": [{"from": "w", "to": "r"}, {"from": "r", "to": "z"}],
            "advice": "디자이너가 있으면 그림도 붙일 수 있어요.",
        },
        ensure_ascii=False,
    )


def test_a_draft_uses_the_team_and_is_not_saved(api: Api, runner: FakeRunner):
    office, people = setup(api, 2)
    drawing(runner, good(people))
    d = api.call("POST", f"/api/offices/{office['id']}/workflows/draft", json={"goal": "신상품 소개 글 쓰고 검토"})
    assert d["title"] == "소개 글" and d["blanks"] == ["주제"]
    assert [(n["id"], n["employee_id"], n["confirm"]) for n in d["nodes"]] == [
        ("n1", people[0]["id"], False),
        ("n2", people[1]["id"], True),
    ]
    assert d["edges"] == [{"source": "n1", "target": "n2"}]
    assert d["advice"].startswith("디자이너")
    assert api.call("GET", f"/api/offices/{office['id']}/workflows") == []  # nothing saved

    req = runner.requests[-1]
    assert req.talk_only and not req.persist_session and req.resume_session is None and req.json_schema
    assert req.task_id < 0 and req.model == "sonnet" and not req.skills and not req.allowed_tools
    assert not os.path.exists(req.workdir) and req.workdir != office["workdir"]  # an empty temp folder, removed
    assert "<goal>\n신상품 소개 글 쓰고 검토\n</goal>" in req.prompt
    assert f'<employee id="{people[0]["id"]}"' in req.prompt and office["workdir"] not in req.prompt

    # the owner saves it as it is: the same rules pass it
    saved = api.call(
        "POST",
        f"/api/offices/{office['id']}/workflows",
        201,
        json={"title": d["title"], "nodes": d["nodes"], "edges": d["edges"]},
    )
    assert saved["blanks"] == ["주제"] and len(saved["nodes"]) == 2


def test_only_this_offices_employees(api: Api, runner: FakeRunner):
    office, people = setup(api, 2)
    other = api.office("다른 팀")
    stranger = api.hire(other["id"], "남")
    raw = json.loads(good(people))
    raw["nodes"][0]["employee_id"] = stranger["id"]
    drawing(runner, json.dumps(raw, ensure_ascii=False))
    d = api.call("POST", f"/api/offices/{office['id']}/workflows/draft", json={"goal": "글"})
    assert [n["employee_id"] for n in d["nodes"]] == [people[1]["id"]]
    assert f'id="{stranger["id"]}"' not in runner.requests[-1].prompt


def test_input_rules(api: Api, runner: FakeRunner):
    office = api.office()
    drawing(runner, "{}")
    assert (
        "채용" in api.call("POST", f"/api/offices/{office['id']}/workflows/draft", 400, json={"goal": "글"})["detail"]
    )
    api.hire(office["id"], "토리")
    api.call("POST", f"/api/offices/{office['id']}/workflows/draft", 400, json={"goal": "   "})
    api.call("POST", f"/api/offices/{office['id']}/workflows/draft", 400, json={"goal": "가" * 201})
    api.call("POST", f"/api/offices/{office['id']}/workflows/draft", 422, json={"goal": "가" * 1001})
    api.call("POST", "/api/offices/999/workflows/draft", 404, json={"goal": "글"})
    assert runner.requests == []  # bad input never reaches claude


def test_failures_are_503(api: Api, runner: FakeRunner):
    office, people = setup(api, 2)
    drawing(runner, "not json")
    assert (
        "다시 눌러"
        in api.call("POST", f"/api/offices/{office['id']}/workflows/draft", 503, json={"goal": "글"})["detail"]
    )
    runner.outcome = lambda r: AgentOutcome(AgentEnd.CRASHED, error="boom")
    api.call("POST", f"/api/offices/{office['id']}/workflows/draft", 503, json={"goal": "글"})
    runner.is_available = False
    assert (
        "claude CLI"
        in api.call("POST", f"/api/offices/{office['id']}/workflows/draft", 503, json={"goal": "글"})["detail"]
    )
    runner.is_available = True
    drawing(runner, good(people))  # a failed draft let go of the one-at-a-time lock
    assert api.call("POST", f"/api/offices/{office['id']}/workflows/draft", json={"goal": "글"})["title"] == "소개 글"


def test_one_draft_at_a_time(api: Api, runner: FakeRunner):
    office, people = setup(api, 2)
    drawing(runner, good(people))
    runner.hold = True
    first: dict = {}
    url = f"/api/offices/{office['id']}/workflows/draft"
    t = _in_background(lambda: first.update(r=api.call("POST", url, json={"goal": "글"})))
    api.wait(lambda: len(runner.running()) == 1, "the first draft is running")
    assert "이미" in api.call("POST", url, 409, json={"goal": "또"})["detail"]
    api.release(runner.running()[0])
    join_ok(t)
    assert first["r"]["title"] == "소개 글"
    runner.hold = False
    api.call("POST", url, json={"goal": "또"})  # free again
