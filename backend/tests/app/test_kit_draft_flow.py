"""✨ 말로 만들기: a talk-only claude run drafts a 🎁 kit; checked, never made until the owner presses 만들기."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import pytest

from app.kit.domain import kit_draft
from app.kit.domain.kit import kit_doc, read_kit
from app.shared.domain import Unavailable
from app.work.domain.ports import AgentEnd, AgentOutcome
from tests.fakes import FakeRunner

from ..conftest import Api

ACCESS = ["research", "write", "develop"]


def answering(runner: FakeRunner, answer: Any) -> None:
    raw = answer if isinstance(answer, str) else json.dumps(answer, ensure_ascii=False)
    runner.outcome = lambda r: AgentOutcome(AgentEnd.DONE, result=raw if r.json_schema else "보고")


def good(**change: Any) -> dict[str, Any]:
    answer: dict[str, Any] = {
        "name": "캠핑 블로그",
        "icon": "🏕️",
        "goal": "매주 캠핑 글 한 편",
        "brief": "존댓말로 써요.\n확인되지 않은 사실은 쓰지 않아요.",
        "own_folder": False,
        "roles": [
            {
                "key": "finder",
                "name": "도토리",
                "role": "자료 조사원",
                "emoji": "🔎",
                "persona": "당신은 꼼꼼한 자료 조사원이에요.",
                "access": "research",
                "model": "sonnet",
            },
            {
                "key": "writer",
                "name": "몽글",
                "role": "블로그 작가",
                "emoji": "✍️",
                "persona": "당신은 블로그 작가예요.",
                "access": "write",
                "model": "haiku",
            },
        ],
        "recipe": {
            "title": "캠핑 글 한 편",
            "about": "주제로 자료 조사 → 글",
            "fields": [
                {"name": "주제", "hint": "어떤 글을 쓸까요?", "example": "겨울 캠핑 준비물"},
                {"name": "없는칸", "hint": "?", "example": "?"},
            ],
            "nodes": [
                {"key": "a", "role": "finder", "prompt": "{주제} 자료를 찾아 정리해 주세요.", "confirm": False},
                {"key": "b", "role": "writer", "prompt": "앞 단계 결과로 글을 써 주세요.", "confirm": True},
            ],
            "edges": [{"from": "a", "to": "b"}],
            "deliverable": "b",
        },
        "schedule": {"days": [1], "at": "09:00"},
        "advice": "",
    }
    answer.update(change)
    return answer


def test_a_draft_opens_as_a_preview_and_makes_nothing(api: Api, runner: FakeRunner):
    answering(runner, good())
    d = api.call("POST", "/api/kits/draft", json={"goal": "매주 화요일에 캠핑 블로그 글 하나 올리고 싶어"})
    kit = d["kit"]
    assert (kit["name"], kit["icon"], kit["own_folder"]) == ("캠핑 블로그", "🏕️", False)
    assert kit["folder"].endswith("/offices/캠핑 블로그") and not Path(kit["folder"]).exists()
    assert [(r["name"], r["access"], r["access_label"], r["model"]) for r in kit["roles"]] == [
        ("도토리", "research", "자료 찾기", "sonnet"),
        ("몽글", "write", "글쓰기", "haiku"),
    ]
    assert d["schedule"] == {"days": [1], "at": "09:00"} and d["advice"] == ""
    recipe = kit["doc"]["recipes"][0]
    assert [n["id"] for n in recipe["nodes"]] == ["n1", "n2"] and recipe["deliverable"] == "n2"
    assert recipe["edges"] == [{"source": "n1", "target": "n2"}]
    assert list(recipe["fields"]) == ["주제"]  # a guide for a blank no step has is left out
    assert api.call("GET", "/api/offices") == []  # nothing made

    req = runner.requests[-1]
    assert req.talk_only and not req.persist_session and req.json_schema and not req.allowed_tools
    assert not os.path.exists(req.workdir)  # an empty temp folder, removed
    assert "<goal>\n매주 화요일에 캠핑 블로그 글 하나 올리고 싶어\n</goal>" in req.prompt
    assert req.prompt.count("<example>") == 3  # the shipped kits show the shape


def test_the_owner_makes_the_changed_draft_and_it_runs_like_any_kit(api: Api, runner: FakeRunner):
    answering(runner, good())
    doc = api.call("POST", "/api/kits/draft", json={"goal": "캠핑 블로그"})["kit"]["doc"]
    doc["roles"][1]["persona"] = "당신은 다정한 블로그 작가예요."  # the owner changed it
    doc["recipes"][0]["nodes"][1]["prompt"] = "앞 단계 결과로 짧은 글을 써 주세요."
    made = api.call("POST", "/api/kits/install", 201, json={"kit": doc, "name": "내 캠핑 글", "brief": None})
    office = api.call("GET", f"/api/offices/{made['office_id']}")
    assert office["name"] == "내 캠핑 글" and office["brief"].startswith("존댓말")
    staff = {e["name"]: e for e in api.call("GET", f"/api/offices/{made['office_id']}/employees")}
    assert staff["몽글"]["persona"] == "당신은 다정한 블로그 작가예요."
    assert staff["몽글"]["permission_mode"] == "acceptEdits" and staff["도토리"]["permission_mode"] == "default"
    [wf] = api.call("GET", f"/api/offices/{made['office_id']}/workflows")
    assert wf["nodes"][1]["prompt"] == "앞 단계 결과로 짧은 글을 써 주세요." and wf["nodes"][1]["confirm"]
    assert wf["deliverable"] == "n2" and wf["fields"]["주제"]["example"] == "겨울 캠핑 준비물"


def test_a_draft_cannot_widen_what_employees_may_do():
    answer = good()
    answer["roles"][0].update(access="bypassPermissions", model="opus")
    answer["roles"][1]["access"] = "admin"
    d = kit_draft.read(json.dumps(answer), ACCESS)
    assert [(r.access, r.model) for r in d.kit.roles] == [("research", "sonnet"), ("research", "haiku")]


def test_a_sent_kit_is_checked_like_a_kit_file(api: Api):
    doc = json.loads((Path(__file__).parents[2] / "app/kit/kits/blog-post.json").read_text(encoding="utf-8"))
    doc["roles"][0]["access"] = "bypass"
    api.call("POST", "/api/kits/install", 400, json={"kit": doc})  # an unknown 권한 묶음
    doc["roles"][0]["access"] = "research"
    doc["recipes"][0]["nodes"][0]["x"] = "40"
    api.call("POST", "/api/kits/install", 400, json={"kit": doc})
    doc["recipes"][0]["nodes"][0]["x"] = 40
    doc["recipes"][0]["deliverable"] = ["n3"]
    api.call("POST", "/api/kits/install", 400, json={"kit": doc})
    assert api.call("GET", "/api/offices") == []  # nothing half-made
    doc["recipes"][0]["deliverable"] = "n3"
    api.call("POST", "/api/kits/install", 201, json={"kit": doc})


@pytest.mark.parametrize(
    "answer",
    [
        "not json",
        "[]",
        {**good(), "roles": []},
        {**good(), "recipe": {**good()["recipe"], "nodes": [{"key": "a", "role": "nobody", "prompt": "x"}]}},
        {
            **good(),
            "recipe": {**good()["recipe"], "edges": [{"from": "a", "to": "b"}, {"from": "b", "to": "a"}]},
        },  # a loop
        {
            **good(),
            "recipe": {
                **good()["recipe"],
                "nodes": [{"key": "a", "role": "finder", "prompt": "{a}{b}{c}{d}", "confirm": False}],
            },
        },  # too many blanks
    ],
)
def test_an_odd_draft_is_a_failed_draft(answer: Any):
    with pytest.raises(Unavailable):
        kit_draft.read(answer if isinstance(answer, str) else json.dumps(answer), ACCESS)


def test_odd_parts_are_left_out_and_the_rest_is_kept():
    answer = good(icon="abc", schedule={"days": [9, -1], "at": "25:00"}, name="\u202e이상한\u200b 이름")
    answer["roles"].append(dict(answer["roles"][0]))  # a repeated key
    answer["roles"].append({**answer["roles"][0], "key": "idle"})  # nobody's step: left out
    answer["recipe"]["nodes"].append({"key": "a", "role": "writer", "prompt": "또 a", "confirm": False})
    answer["recipe"]["edges"].append({"from": "a", "to": "ghost"})
    answer["recipe"]["deliverable"] = "ghost"
    d = kit_draft.read(json.dumps(answer), ACCESS)
    assert d.kit.icon == "✨" and d.kit.name == "이상한 이름" and d.schedule is None
    assert [r.key for r in d.kit.roles] == ["finder", "writer"]
    [recipe] = d.kit.recipes
    assert [n.id for n in recipe.nodes] == ["n1", "n2"] and recipe.deliverable is None
    assert read_kit(kit_doc(d.kit)) == d.kit  # round trip


def test_a_draft_needs_a_short_wish(api: Api):
    api.call("POST", "/api/kits/draft", 400, json={"goal": "  "})
    api.call("POST", "/api/kits/draft", 400, json={"goal": "가" * 301})
