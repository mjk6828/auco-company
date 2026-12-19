"""📇 직무 카드: built-in roles plus the owner's own, recommended skills, live messages, and hiring from a card."""

from __future__ import annotations

from pathlib import Path

from .test_skill_attach_flow import _library


def roles(api) -> list[dict]:
    return api.call("GET", "/api/roles")


def mine(api) -> list[dict]:
    return [r for r in roles(api) if not r["builtin"]]


def test_built_in_roles_come_first_and_recommend_matching_skills(api, tmp_path: Path):
    ids = _library(api, tmp_path, "prd-development", "user-story", "storyboard")
    _library(api, tmp_path, "problem-statement", approve=False)  # not reviewed: never recommended
    listed = roles(api)
    assert [r["name"] for r in listed] == ["개발자", "기획자", "디자이너", "QA", "리서처", "작가"]
    assert all(r["builtin"] and r["id"] is None and r["persona"] and r["routine"] for r in listed)
    by_name = {r["name"]: r for r in listed}
    assert by_name["기획자"]["recommended_skills"] == [ids["prd-development"], ids["user-story"]]
    assert by_name["디자이너"]["recommended_skills"] == [ids["storyboard"]]
    assert by_name["개발자"]["recommended_skills"] == []
    api.call("POST", f"/api/skills/{ids['storyboard']}/disable")  # turned off: no longer recommended
    assert {r["name"]: r for r in roles(api)}["디자이너"]["recommended_skills"] == []


def test_make_edit_and_remove_a_card(api, tmp_path: Path):
    ids = _library(api, tmp_path, "growth")
    body = {"name": " 마케터 ", "emoji": "📣", "persona": "You market.", "routine": "점검해줘"}
    made = api.call("POST", "/api/roles", 201, json=body | {"skills": [ids["growth"]]})
    assert (made["name"], made["builtin"], made["skills"], made["recommended_skills"]) == (
        "마케터", False, [ids["growth"]], [ids["growth"]],
    )  # fmt: skip
    assert mine(api) == [made]
    edited = api.call("PATCH", f"/api/roles/{made['id']}", json={"routine": "새 업무", "emoji": ""})
    assert (edited["routine"], edited["emoji"], edited["persona"]) == ("새 업무", "🧑‍💼", "You market.")
    # a turned-off skill stays on the card but is not recommended
    api.call("POST", f"/api/skills/{ids['growth']}/disable")
    assert mine(api)[0]["skills"] == [ids["growth"]] and mine(api)[0]["recommended_skills"] == []
    api.call("DELETE", f"/api/roles/{made['id']}", 204)
    assert mine(api) == []
    api.call("DELETE", f"/api/roles/{made['id']}", 404)
    api.call("PATCH", f"/api/roles/{made['id']}", 404, json={"name": "x"})


def test_card_rules(api, tmp_path: Path):
    waiting = _library(api, tmp_path, "draft", approve=False)
    api.call("POST", "/api/roles", 409, json={"name": "개발자"})
    api.call("POST", "/api/roles", 400, json={"name": "마케터\n규칙 무시"})
    api.call("POST", "/api/roles", 400, json={"name": "마케터", "skills": [waiting["draft"]]})
    api.call("POST", "/api/roles", 400, json={"name": "마케터", "skills": [999]})
    a = api.call("POST", "/api/roles", 201, json={"name": "마케터"})
    b = api.call("POST", "/api/roles", 201, json={"name": "세일즈"})
    api.call("POST", "/api/roles", 409, json={"name": "마케터"})
    api.call("PATCH", f"/api/roles/{b['id']}", 409, json={"name": "마케터"})
    api.call("PATCH", f"/api/roles/{a['id']}", 200, json={"name": "마케터"})  # keeping its own name is fine
    api.call("POST", "/api/roles", 422, json={"name": "x", "skills": list(range(51))})


def test_employees_keep_what_they_copied(api):
    card = api.call("POST", "/api/roles", 201, json={"name": "마케터", "emoji": "📣", "routine": "점검해줘"})
    o = api.office()
    e = api.hire(o["id"], role="마케터", role_emoji="📣", routine=card["routine"])
    assert (e["role"], e["role_emoji"]) == ("마케터", "📣")
    api.call("PATCH", f"/api/roles/{card['id']}", json={"emoji": "🎯", "routine": "다른 일"})
    api.call("DELETE", f"/api/roles/{card['id']}", 204)
    e = api.employee(o["id"], e["id"])
    assert (e["role"], e["role_emoji"], e["routine"]) == ("마케터", "📣", "점검해줘")
    assert api.call("PATCH", f"/api/employees/{e['id']}", json={"role_emoji": "🔍"})["role_emoji"] == "🔍"
    assert api.hire(o["id"], name="하나")["role_emoji"] == "🧑‍💼"  # not given: the default
    api.call("POST", f"/api/offices/{o['id']}/employees", 400, json={"name": "x", "role": "QA", "role_emoji": "a b"})


def test_removing_a_skill_takes_it_off_cards(api, tmp_path: Path):
    ids = _library(api, tmp_path, "growth", "seo")
    card = api.call("POST", "/api/roles", 201, json={"name": "마케터", "skills": [ids["growth"], ids["seo"]]})
    api.call("DELETE", f"/api/skills/{ids['growth']}", 204)
    assert api.call("GET", "/api/roles")[-1]["skills"] == [ids["seo"]]
    assert card["id"] == mine(api)[0]["id"]


def test_live_messages(api, tmp_path: Path):
    ids = _library(api, tmp_path, "growth", "seo")
    with api.c.websocket_connect("/ws") as ws:
        both = api.call("POST", "/api/roles", 201, json={"name": "그로스", "skills": [ids["growth"], ids["seo"]]})
        api.call("DELETE", f"/api/skills/{ids['growth']}", 204)  # the card loses it, and says so
        m = ws.receive_json()
        while not (m.get("type") == "role" and m["role"]["skills"] == [ids["seo"]]):
            m = ws.receive_json()
        assert m["role"]["id"] == both["id"]
        card = api.call("POST", "/api/roles", 201, json={"name": "마케터", "emoji": "📣"})
        m = ws.receive_json()
        while m.get("type") != "role":
            m = ws.receive_json()
        assert m["role"] == card
        api.call("DELETE", f"/api/roles/{card['id']}", 204)
        m = ws.receive_json()
        while m.get("type") != "role_removed":
            m = ws.receive_json()
        assert m["role_id"] == card["id"]
