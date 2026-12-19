"""🏢 Divisions through the API: grouping offices, the head team, and what happens when things go away."""

from ..conftest import Api


def division(api: Api, name: str = "본업", emoji: str = "🏢", expect: int = 201) -> dict:
    return api.call("POST", "/api/divisions", expect, json={"name": name, "emoji": emoji})


def move(api: Api, office_id: int, division_id: int | None, expect: int = 200) -> dict:
    return api.call("PUT", f"/api/offices/{office_id}/division", expect, json={"division_id": division_id})


def divisions(api: Api) -> list[dict]:
    return api.call("GET", "/api/divisions")


def test_group_offices_and_pick_a_head(api: Api):
    a, b, c = api.office("가팀"), api.office("나팀"), api.office("다팀")
    d = division(api)
    assert (d["name"], d["emoji"], d["office_ids"], d["head_office_id"]) == ("본업", "🏢", [], None)
    assert move(api, a["id"], d["id"])["division_id"] == d["id"]
    move(api, b["id"], d["id"])
    assert divisions(api)[0]["office_ids"] == [a["id"], b["id"]]
    head = api.call("PATCH", f"/api/divisions/{d['id']}", json={"head_office_id": b["id"]})
    assert head["head_office_id"] == b["id"]
    api.call("PATCH", f"/api/divisions/{d['id']}", 400, json={"head_office_id": c["id"]})  # not a member
    renamed = api.call("PATCH", f"/api/divisions/{d['id']}", json={"name": "핵심", "emoji": "⭐"})
    assert (renamed["name"], renamed["emoji"], renamed["head_office_id"]) == ("핵심", "⭐", b["id"])  # head kept
    offices = {o["id"]: o for o in api.call("GET", "/api/offices")}
    assert offices[a["id"]]["division_id"] == d["id"] and offices[c["id"]]["division_id"] is None


def test_leaving_or_closing_the_head_team_leaves_no_head(api: Api):
    a, b = api.office("가팀"), api.office("나팀")
    d = division(api)
    move(api, a["id"], d["id"])
    move(api, b["id"], d["id"])
    api.call("PATCH", f"/api/divisions/{d['id']}", json={"head_office_id": a["id"]})
    move(api, a["id"], None)
    assert divisions(api)[0]["head_office_id"] is None and divisions(api)[0]["office_ids"] == [b["id"]]
    api.call("PATCH", f"/api/divisions/{d['id']}", json={"head_office_id": b["id"]})
    api.call("DELETE", f"/api/offices/{b['id']}", 204)
    assert divisions(api)[0] | {"created_at": None} == {
        "id": d["id"],
        "name": "본업",
        "emoji": "🏢",
        "head_office_id": None,
        "office_ids": [],
        "created_at": None,
    }


def test_deleting_a_division_keeps_its_offices(api: Api):
    a = api.office()
    d = division(api)
    move(api, a["id"], d["id"])
    api.call("DELETE", f"/api/divisions/{d['id']}", 204)
    assert divisions(api) == []
    assert api.call("GET", f"/api/offices/{a['id']}")["division_id"] is None
    api.call("DELETE", f"/api/divisions/{d['id']}", 404)
    move(api, a["id"], 999, 404)
    move(api, 999, None, 404)


def test_limits_and_blurb(api: Api):
    for i in range(10):
        division(api, f"본부{i}")
    division(api, "하나 더", expect=409)
    api.call("PATCH", "/api/divisions/1", 400, json={"name": " "})
    o = api.office()
    assert api.call("PATCH", f"/api/offices/{o['id']}", json={"blurb": "결제를 맡아요"})["blurb"] == "결제를 맡아요"
    api.call("PATCH", f"/api/offices/{o['id']}", 400, json={"blurb": "가" * 101})
