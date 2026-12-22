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
    assert d["edges"] == [{"source": "n1", "target": "n2", "when": "", "otherwise": False, "again": False}]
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


# ---------- 💬 말로 고치기 ----------


def current(people: list[dict]) -> dict:
    a, b = people[0]["id"], people[1]["id"]
    return {
        "title": "소개 글",
        "about": "소개 글 한 편",
        "nodes": [
            {"id": "n1", "employee_id": a, "prompt": "{주제} 소개 글을 써 줘", "confirm": False, "x": 40, "y": 40},
            {"id": "n2", "employee_id": b, "prompt": "검토해 줘", "confirm": True, "x": 300, "y": 40},
        ],
        "edges": [{"source": "n1", "target": "n2"}],
        "fields": {"주제": {"hint": "무엇에 대해", "example": "홈카페", "long": True}},
        "deliverable": None,
    }


def revised(people: list[dict]) -> str:
    a, b = people[0]["id"], people[1]["id"]
    return json.dumps(
        {
            "title": "소개 글",
            "about": "",
            "nodes": [
                {"key": "n1", "employee_id": a, "prompt": "{주제} 소개 글을 짧게 써 줘", "confirm": False},
                {"key": "n2", "employee_id": b, "prompt": "검토해 줘", "confirm": True},
                {"key": "new1", "employee_id": a, "prompt": "홍보 문구 세 줄", "confirm": False},
            ],
            "edges": [{"from": "n1", "to": "n2"}, {"from": "n2", "to": "new1"}],
            "fields": [],
            "deliverable": "n2",
            "advice": "",
            "changes": ["글을 짧게 쓰라고 했어요", "홍보 문구 단계를 더했어요"],
        },
        ensure_ascii=False,
    )


def test_revise_changes_the_editor_recipe_and_saves_nothing(api: Api, runner: FakeRunner):
    office, people = setup(api, 2)
    drawing(runner, revised(people))
    url = f"/api/offices/{office['id']}/workflows/draft"
    d = api.call("POST", url, json={"ask": "짧게 쓰고 홍보 문구도", "current": current(people)})
    assert [n["id"] for n in d["nodes"]] == ["n1", "n2", "n3"]
    assert d["changes"] == ["글을 짧게 쓰라고 했어요", "홍보 문구 단계를 더했어요"]
    assert d["about"] == "소개 글 한 편" and d["fields"]["주제"] == {
        "hint": "무엇에 대해",
        "example": "홈카페",
        "long": True,
    }  # 📄 stays as the owner set it
    assert d["deliverable"] == "n2" and "publish_to" not in d and "publish_stage" not in d
    assert api.call("GET", f"/api/offices/{office['id']}/workflows") == []

    req = runner.requests[-1]
    assert req.talk_only and not req.allowed_tools and office["workdir"] not in req.prompt
    assert "<ask>\n짧게 쓰고 홍보 문구도\n</ask>" in req.prompt and "<recipe>" in req.prompt


def test_revise_input_rules(api: Api, runner: FakeRunner):
    office, people = setup(api, 2)
    drawing(runner, revised(people))
    url = f"/api/offices/{office['id']}/workflows/draft"
    cur = current(people)
    assert api.call("POST", url, 400, json={"ask": "고쳐"})["detail"] == "고칠 말과 지금 레시피를 함께 보내 주세요."
    assert api.call("POST", url, 400, json={"current": cur})["detail"] == "고칠 말과 지금 레시피를 함께 보내 주세요."
    both = api.call("POST", url, json={"goal": "새로", "ask": "고쳐", "current": cur})  # ask wins: it is a 고치기
    assert "<ask>" in runner.requests[-1].prompt and both["changes"]
    runner.requests.clear()
    assert api.call("POST", url, 400, json={"ask": " ", "current": cur})["detail"].startswith("어떻게 고칠지")
    stranger = {**cur, "nodes": [{**cur["nodes"][0], "employee_id": 99999}, cur["nodes"][1]]}
    assert "없는 직원" in api.call("POST", url, 400, json={"ask": "고쳐", "current": stranger})["detail"]
    loop = {**cur, "edges": cur["edges"] + [{"source": "n2", "target": "n1"}]}
    api.call("POST", url, 400, json={"ask": "고쳐", "current": loop})
    blanks = {**cur, "nodes": [{**cur["nodes"][0], "prompt": "{a}{b}{c}{d}{e}{f}"}, cur["nodes"][1]]}
    assert "빈칸" in api.call("POST", url, 400, json={"ask": "고쳐", "current": blanks})["detail"]
    assert not any(r.json_schema for r in runner.requests)  # none of them asked claude
    # an unsaved recipe without a title or an employee yet is fine
    loose = {**cur, "title": "", "nodes": [{**cur["nodes"][0], "employee_id": None}, cur["nodes"][1]]}
    assert api.call("POST", url, json={"ask": "고쳐", "current": loose})["title"] == "소개 글"


def test_revise_answer_that_breaks_fails(api: Api, runner: FakeRunner):
    office, people = setup(api, 2)
    drawing(runner, "not json")
    url = f"/api/offices/{office['id']}/workflows/draft"
    api.call("POST", url, 503, json={"ask": "고쳐", "current": current(people)})


# ---------- 💬 결과로 고치기 ----------


def test_revise_with_a_finished_run_puts_its_results_in_data_blocks(api: Api, runner: FakeRunner):
    from .test_workflow_flow import answer, node, run, save, wait_run

    runner.outcome = answer()
    office, people = setup(api, 2)
    body = {
        "title": "소개 글",
        "nodes": [node("n1", people[0], "{주제} 초안"), node("n2", people[1], "검토")],
        "edges": [{"source": "n1", "target": "n2"}],
    }
    wf = save(api, office, body)
    done = wait_run(api, run(api, wf, 주제="홈카페")["id"], "done")["run"]
    api.call("PUT", f"/api/runs/{done['id']}/rating", json={"rating": "unused"})

    drawing(runner, revised(people))
    url = f"/api/offices/{office['id']}/workflows/draft"
    cur = {k: wf[k] for k in ("title", "about", "nodes", "edges", "fields", "deliverable")}
    ask = {"ask": "글이 너무 길었어", "current": cur, "workflow_id": wf["id"], "run_id": done["id"]}
    api.call("POST", url, json=ask)
    p = runner.requests[-1].prompt
    assert '<result kind="final result" step="n2">' in p and '<result kind="step result" step="n1">' in p
    assert '<result kind="owner rating">\n👎 못 썼어요\n</result>' in p
    assert p.index("<recipe>") < p.index("<result") < p.index("<employee")

    # only a finished run of this very recipe
    other = save(api, office, {**body, "title": "다른 글"})
    for bad in ({"workflow_id": other["id"]}, {"workflow_id": None}, {"run_id": 99999}):
        assert "끝난 실행만" in api.call("POST", url, 400, json={**ask, **bad})["detail"]


# ---------- 🙋 먼저 물어보고 짜기 ----------

QUESTIONS = {
    "questions": [
        {
            "kind": "source",
            "ask": "브리핑은 어디서 오나요?",
            "why": "넣을 칸을 만들어요",
            "options": [{"value": "paste", "label": "붙여넣어요"}, {"value": "web", "label": "찾아요"}],
            "suggested": 0,
        }
    ]
}


def test_questions_then_a_draft_from_the_answers(api: Api, runner: FakeRunner):
    office, people = setup(api, 2)
    url = f"/api/offices/{office['id']}/workflows/draft"
    drawing(runner, json.dumps(QUESTIONS, ensure_ascii=False))
    got = api.call("POST", f"{url}/questions", json={"goal": "브리핑으로 글 쓰기"})
    assert got == {**QUESTIONS, "fallback": False}
    req = runner.requests[-1]
    assert req.talk_only and not req.allowed_tools and "<goal>\n브리핑으로 글 쓰기\n</goal>" in req.prompt
    assert office["workdir"] not in req.prompt

    raw = json.loads(good(people))
    raw |= {"because": [{"kind": "source", "step": "w", "text": "붙여넣은 글을 읽어요"}], "material_blank": "주제"}
    drawing(runner, json.dumps(raw, ensure_ascii=False))
    answers = [{"kind": "source", "value": "paste", "ask": "브리핑은 어디서 오나요?", "text": "붙여넣어요"}]
    d = api.call("POST", url, json={"goal": "브리핑으로 글 쓰기", "answers": answers, "long_material": True})
    assert d["because"] == [{"kind": "source", "node_id": "n1", "text": "붙여넣은 글을 읽어요"}]
    assert d["fields"]["주제"]["long"] is True
    assert '<answer kind="source">' in runner.requests[-1].prompt
    assert "material_blank" in (runner.requests[-1].json_schema or "")

    # without answers nothing changes
    d = api.call("POST", url, json={"goal": "브리핑으로 글 쓰기"})
    assert d["because"] == [] and not any(f["long"] for f in d["fields"].values())
    assert "material_blank" not in (runner.requests[-1].json_schema or "")


def test_questions_that_fail_become_the_apps_own(api: Api, runner: FakeRunner):
    office, _ = setup(api, 1)
    drawing(runner, "not json")
    got = api.call("POST", f"/api/offices/{office['id']}/workflows/draft/questions", json={"goal": "글"})
    assert got["fallback"] is True and [q["kind"] for q in got["questions"]] == ["source", "risk", "use"]


def test_question_and_answer_input_rules(api: Api, runner: FakeRunner):
    empty = api.office("빈 팀")
    api.call("POST", f"/api/offices/{empty['id']}/workflows/draft/questions", 400, json={"goal": "글"})
    office, _ = setup(api, 1)
    url = f"/api/offices/{office['id']}/workflows/draft"
    api.call("POST", f"{url}/questions", 400, json={"goal": " "})
    api.call("POST", "/api/offices/999/workflows/draft/questions", 404, json={"goal": "글"})
    a = {"kind": "source", "value": "paste", "ask": "?", "text": "붙여넣기"}
    for bad in ([{**a, "kind": "x"}], [{**a, "value": "facts"}], [{**a, "text": " "}], [a, a]):
        api.call("POST", url, 400, json={"goal": "글", "answers": bad})
    assert runner.requests == []


def test_a_lone_surrogate_in_the_answer_is_dropped_not_a_500(api: Api, runner: FakeRunner):
    office, people = setup(api, 2)
    url = f"/api/offices/{office['id']}/workflows/draft"
    odd = json.loads(json.dumps(QUESTIONS))
    odd["questions"][0]["ask"] = "재료\ud800는?"
    drawing(runner, json.dumps(odd))
    assert api.call("POST", f"{url}/questions", json={"goal": "글"})["questions"][0]["ask"] == "재료는?"
    raw = json.loads(good(people)) | {
        "title": "글\ud800",
        "because": [{"kind": "source", "step": "w", "text": "읽어요\ud800"}],
        "material_blank": "",
    }
    drawing(runner, json.dumps(raw))
    answers = [{"kind": "source", "value": "paste", "ask": "?", "text": "붙여넣어요"}]
    d = api.call("POST", url, json={"goal": "글", "answers": answers})
    assert d["title"] == "글" and d["because"][0]["text"] == "읽어요"


def test_revise_ignores_question_answers(api: Api, runner: FakeRunner):
    office, people = setup(api, 2)
    drawing(runner, revised(people))
    answers = [{"kind": "source", "value": "paste", "ask": "?", "text": "붙여넣어요"}]
    cur = {**current(people), "fields": {}}
    body = {"ask": "고쳐", "current": cur, "answers": answers, "long_material": True}
    d = api.call("POST", f"/api/offices/{office['id']}/workflows/draft", json=body)
    assert "<answer" not in runner.requests[-1].prompt and d["because"] == []
    assert not any(f["long"] for f in d["fields"].values())


def test_questions_without_claude_are_the_apps_own(api: Api, runner: FakeRunner):
    office, _ = setup(api, 1)
    runner.outcome = lambda r: AgentOutcome(AgentEnd.FAILED, error="x")
    got = api.call("POST", f"/api/offices/{office['id']}/workflows/draft/questions", json={"goal": "글"})
    assert got["fallback"] is True


def test_questions_with_no_claude_at_all_say_so(api: Api, runner: FakeRunner, monkeypatch):
    office, _ = setup(api, 1)
    monkeypatch.setattr(runner, "available", lambda: False)
    got = api.call("POST", f"/api/offices/{office['id']}/workflows/draft/questions", 503, json={"goal": "글"})
    assert "claude CLI" in got["detail"]
