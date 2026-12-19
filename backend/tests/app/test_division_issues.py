"""🏢 본부 이슈: the head and the teams' leads meet (no tools) → the owner checks the split → ▶ 나누기 makes team
issues and opens their meetings → a later team starts once the earlier team's issue is ✅ done, with its report →
every part ended → the head's division report → ✅ 완료.

The fake runner plays everyone: it answers by the kind of turn."""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

from app.work.domain.ports import AgentEnd, AgentOutcome, AgentRequest

from ..conftest import Api


def outcome(
    split: Callable[[], dict[str, Any]], lead_ids: dict[str, int], bad_split: bool = False
) -> Callable[[AgentRequest], AgentOutcome]:
    """division close → split; team open → nobody invited; team close → a plan for the lead itself;
    plan task → "<prompt> 했어요"; team report → "<team> 보고"; division report → "본부 보고"."""

    def me(r: AgentRequest) -> int:
        name = re.match(r"You are (\S+?),", r.system_prompt or "")
        return lead_ids[name.group(1)] if name else 0

    def answer(r: AgentRequest) -> AgentOutcome:
        schema = r.json_schema or ""
        if '"parts"' in schema:
            body = "이건 JSON이 아니에요" if bad_split else json.dumps(split())
        elif '"attendees"' in schema:
            body = json.dumps({"speech": "시작해요", "attendees": []})
        elif '"tasks"' in schema:
            body = json.dumps(
                {"summary": "혼자 해요", "tasks": [{"assignee_id": me(r), "prompt": "몫 하기", "after": []}]}
            )
        elif "Every team's share of this work has ended" in r.prompt:
            body = "[완료] 본부 보고"
        elif "Write the report" in r.prompt:
            body = f"{r.workdir.rsplit('/', 1)[-1]} 보고: 다 했어요"
        elif r.talk_only:
            body = f"의견 #{r.task_id}"
        else:
            body = f"{r.prompt} 했어요"
        return AgentOutcome(AgentEnd.DONE, result=body, cost_usd=0.001, session_id=f"s-{r.task_id}")

    return answer


def setup(api: Api, tmp_path: Path) -> tuple[dict, list[dict], dict[str, int]]:
    """Three teams (가팀 heads the division), each with a 👑 lead and nobody else."""
    offices, leads = [], {}
    for team, lead in (("가팀", "가람"), ("나팀", "나리"), ("다팀", "다온")):
        folder = tmp_path / team
        folder.mkdir()
        o = api.call("POST", "/api/offices", 201, json={"name": team, "workdir": str(folder)})
        e = api.hire(o["id"], lead)
        api.call("POST", f"/api/employees/{e['id']}/lead", json={"lead": True})
        offices.append(o)
        leads[lead] = e["id"]
    d = api.call("POST", "/api/divisions", 201, json={"name": "본업"})
    for o in offices:
        api.call("PUT", f"/api/offices/{o['id']}/division", json={"division_id": d["id"]})
    api.call("PATCH", f"/api/divisions/{d['id']}", json={"head_office_id": offices[0]["id"]})
    return d, offices, leads


def two_parts(offices: list[dict]) -> Callable[[], dict[str, Any]]:
    return lambda: {
        "summary": "가팀이 API, 나팀이 화면",
        "parts": [
            {"office_id": offices[0]["id"], "title": "결제 API", "body": "API를 만들어요", "after": []},
            {"office_id": offices[1]["id"], "title": "결제 화면", "body": "화면을 붙여요", "after": [0]},
        ],
    }


def post(api: Api, division_id: int, **kw: Any) -> dict:
    body = {"title": "결제 넣기", "body": "쇼핑몰과 유튜브에", **kw}
    return api.call("POST", f"/api/divisions/{division_id}/issues", 201, json=body)


def detail(api: Api, issue_id: int) -> dict:
    return api.call("GET", f"/api/division-issues/{issue_id}")


def wait(api: Api, issue_id: int, status: str) -> dict:
    api.wait(lambda: detail(api, issue_id)["issue"]["status"] == status, f"division issue → {status}", timeout=8)
    return detail(api, issue_id)["issue"]


def team_issue(api: Api, issue_id: int) -> dict:
    return api.call("GET", f"/api/issues/{issue_id}")


def wait_team(api: Api, issue_id: int, status: str) -> dict:
    api.wait(lambda: team_issue(api, issue_id)["issue"]["status"] == status, f"team issue → {status}", timeout=8)
    return team_issue(api, issue_id)


def run_team(api: Api, issue_id: int) -> dict:
    """The team's own flow up to the lead's report: the owner approves the plan."""
    planned = wait_team(api, issue_id, "planned")["issue"]
    key = planned["plan"]["key"]
    api.call("POST", f"/api/issues/{issue_id}/plan/approve", json={"plan_key": key})
    return wait_team(api, issue_id, "review")["issue"]


def split_ready(api: Api, tmp_path: Path, **kw: Any) -> tuple[dict, list[dict], dict[str, int], dict]:
    d, offices, leads = setup(api, tmp_path)
    api.runner.outcome = outcome(kw.pop("split", None) or two_parts(offices), leads, **kw)
    i = post(api, d["id"])
    api.call("POST", f"/api/division-issues/{i['id']}/start")
    return d, offices, leads, wait(api, i["id"], "split_ready")


def approve(api: Api, issue: dict, status: int = 200) -> dict:
    return api.call(
        "POST", f"/api/division-issues/{issue['id']}/split/approve", status, json={"split_key": issue["split_key"]}
    )


def test_the_whole_way_from_meeting_to_division_report(api: Api, tmp_path: Path):
    d, offices, leads, i = split_ready(api, tmp_path)
    assert i["office_ids"] == [o["id"] for o in offices]  # every team takes part by default
    assert i["head_id"] == leads["가람"] and i["head_office_id"] == offices[0]["id"]
    notes = detail(api, i["id"])["notes"]
    assert [(n["kind"], n["speaker_id"]) for n in notes] == [
        ("open", leads["가람"]),
        ("opinion", leads["나리"]),
        ("opinion", leads["다온"]),
        ("close", leads["가람"]),
    ]
    talks = api.runner.requests
    assert len(talks) == 4 and all(r.talk_only and r.resume_session is None and r.approval_token is None for r in talks)
    assert all("Several teams" in r.system_prompt for r in talks)
    assert '"parts"' in (talks[3].json_schema or "") and talks[0].json_schema is None
    assert talks[1].workdir.endswith("나팀")  # each lead talks from their own office
    assert [(p["team"], p["state"]) for p in i["parts"]] == [("가팀", "proposed"), ("나팀", "proposed")]
    assert not api.call("GET", f"/api/offices/{offices[0]['id']}/issues")  # nothing on a board before ▶ 나누기

    running = approve(api, i)
    assert running["status"] == "running"
    assert [p["state"] for p in running["parts"]] == ["started", "waiting"]
    first = running["parts"][0]["issue_id"]
    t = team_issue(api, first)["issue"]
    assert (t["office_id"], t["title"], t["parent_id"], t["part_index"]) == (offices[0]["id"], "결제 API", i["id"], 0)
    assert t["status"] in ("meeting", "planned") and t["lead_id"] == leads["가람"]  # its meeting opened at once

    run_team(api, first)  # 가팀's report is in: review is not enough, the owner has to ✅ it
    assert [p["state"] for p in detail(api, i["id"])["issue"]["parts"]] == ["started", "waiting"]
    assert not api.call("GET", f"/api/offices/{offices[1]['id']}/issues")

    api.call("POST", f"/api/issues/{first}/done")
    api.wait(lambda: detail(api, i["id"])["issue"]["parts"][1]["issue_id"] is not None, "나팀 starts")
    second = detail(api, i["id"])["issue"]["parts"][1]["issue_id"]
    t2 = team_issue(api, second)["issue"]
    assert t2["handoff"] == [{"team": "가팀", "text": "가팀 보고: 다 했어요"}]
    opening = next(
        r for r in api.runner.requests if r.workdir.endswith("나팀") and '"attendees"' in (r.json_schema or "")
    )
    assert '<result kind="earlier team report" by="가팀">\n가팀 보고: 다 했어요' in opening.prompt

    run_team(api, second)
    api.call("POST", f"/api/issues/{second}/done")
    done = wait(api, i["id"], "review")
    assert done["report"] == "[완료] 본부 보고"
    report = next(r for r in api.runner.requests if "Every team's share" in r.prompt)
    assert report.talk_only and report.workdir.endswith("가팀")
    assert (
        "[완료]" in report.prompt
        and "가팀 보고: 다 했어요" in report.prompt
        and "나팀 보고: 다 했어요" in report.prompt
    )
    box = api.call("GET", f"/api/offices/{offices[0]['id']}/reports")
    assert box[0]["kind"] == "division_report" and box[0]["division_issue_id"] == i["id"]

    assert api.call("POST", f"/api/division-issues/{i['id']}/done")["status"] == "done"
    api.call("POST", f"/api/division-issues/{i['id']}/done", 409)


def test_the_owner_edits_the_split_and_a_stale_key_is_refused(api: Api, tmp_path: Path):
    _, offices, _, i = split_ready(api, tmp_path)
    edit = {
        "summary": "다팀만",
        "parts": [{"office_id": offices[2]["id"], "title": "혼자 다", "body": "", "after": []}],
        "split_key": i["split_key"],
    }
    edited = api.call("PUT", f"/api/division-issues/{i['id']}/split", json=edit)
    assert [p["team"] for p in edited["parts"]] == ["다팀"]
    approve(api, i, 409)  # the key of the split before the edit
    bad = {**edit, "split_key": edited["split_key"], "parts": [{"office_id": 999, "title": "x", "after": []}]}
    api.call("PUT", f"/api/division-issues/{i['id']}/split", 400, json=bad)
    assert approve(api, edited)["parts"][0]["state"] == "started"


def test_a_closed_earlier_part_blocks_the_next_until_the_owner_decides(api: Api, tmp_path: Path):
    _, offices, _, i = split_ready(api, tmp_path)
    running = approve(api, i)
    first = running["parts"][0]["issue_id"]
    wait_team(api, first, "planned")
    api.call("POST", f"/api/issues/{first}/close")
    api.wait(lambda: detail(api, i["id"])["issue"]["parts"][1]["state"] == "blocked", "나팀 blocked")
    api.call("POST", f"/api/division-issues/{i['id']}/parts/0", 409, json={"start": True})  # not blocked
    started = api.call("POST", f"/api/division-issues/{i['id']}/parts/1", json={"start": True})
    second = started["parts"][1]["issue_id"]
    assert team_issue(api, second)["issue"]["handoff"] == []  # nothing done before it: no report to pass on
    run_team(api, second)
    api.call("POST", f"/api/issues/{second}/done")
    wait(api, i["id"], "review")
    report = next(r for r in api.runner.requests if "Every team's share" in r.prompt)
    assert "[일부 완료]" in report.prompt and "못 함(닫힘)" in report.prompt


def test_skipping_the_last_waiting_part_collects_what_was_done(api: Api, tmp_path: Path):
    _, _, _, i = split_ready(api, tmp_path)
    approve(api, i)
    skipped = api.call("POST", f"/api/division-issues/{i['id']}/parts/1", json={"start": False})
    assert [p["state"] for p in skipped["parts"]] == ["started", "skipped"]
    first = skipped["parts"][0]["issue_id"]
    run_team(api, first)
    api.call("POST", f"/api/issues/{first}/done")
    wait(api, i["id"], "review")
    report = next(r for r in api.runner.requests if "Every team's share" in r.prompt)
    assert "못 함(건너뜀)" in report.prompt


def test_closing_the_division_issue_closes_the_teams_issues(api: Api, tmp_path: Path):
    _, _, _, i = split_ready(api, tmp_path)
    first = approve(api, i)["parts"][0]["issue_id"]
    closed = api.call("POST", f"/api/division-issues/{i['id']}/close")
    assert closed["status"] == "closed"
    api.wait(lambda: team_issue(api, first)["issue"]["status"] == "closed", "team issue closed")
    api.call("POST", f"/api/division-issues/{i['id']}/close", 409)


def test_an_unreadable_split_fails_the_meeting_and_it_can_meet_again(api: Api, tmp_path: Path):
    d, offices, leads = setup(api, tmp_path)
    api.runner.outcome = outcome(two_parts(offices), leads, bad_split=True)
    i = post(api, d["id"])
    api.call("POST", f"/api/division-issues/{i['id']}/start")
    failed = wait(api, i["id"], "failed")
    assert failed["failed_in"] == "meeting" and "나누기 안" in failed["failure"]
    api.call("POST", f"/api/division-issues/{i['id']}/recollect", 409)  # it failed in the meeting, not the report
    api.runner.outcome = outcome(two_parts(offices), leads)
    again = api.call("POST", f"/api/division-issues/{i['id']}/start", json={"note": "API부터"})
    assert again["status"] == "meeting" and again["notes"] == ["API부터"]
    wait(api, i["id"], "split_ready")
    assert "API부터" in api.runner.requests[-1].prompt


def test_who_may_take_part_and_who_heads_it(api: Api, tmp_path: Path):
    d, offices, leads = setup(api, tmp_path)
    loner = api.call("POST", "/api/offices", 201, json={"name": "남", "workdir": str(api.workdir)})
    post(api, d["id"], office_ids=[offices[0]["id"]])
    r = api.c.post(f"/api/divisions/{d['id']}/issues", json={"title": "x", "office_ids": [loner["id"]]})
    assert r.status_code == 400 and "이 본부의 팀만" in r.json()["detail"]
    api.call("POST", "/api/divisions/999/issues", 404, json={"title": "x"})

    api.call("POST", f"/api/employees/{leads['가람']}/lead", json={"lead": False})
    i = post(api, d["id"])
    r = api.c.post(f"/api/division-issues/{i['id']}/start")
    assert r.status_code == 400 and "팀장이 없어요" in r.json()["detail"]
    api.call("PATCH", f"/api/divisions/{d['id']}", json={"head_office_id": None})
    r = api.c.post(f"/api/division-issues/{i['id']}/start")
    assert r.status_code == 400 and "본부장 팀" in r.json()["detail"]


def test_a_missing_lead_leaves_an_empty_seat_in_the_division_meeting(api: Api, tmp_path: Path):
    d, offices, leads = setup(api, tmp_path)
    api.call("POST", f"/api/employees/{leads['나리']}/lead", json={"lead": False})
    api.runner.outcome = outcome(two_parts(offices), leads)
    i = post(api, d["id"])
    api.call("POST", f"/api/division-issues/{i['id']}/start")
    wait(api, i["id"], "split_ready")
    notes = detail(api, i["id"])["notes"]
    assert [(n["kind"], n["office_id"]) for n in notes][1] == ("opinion", offices[1]["id"])
    assert notes[1]["speaker_id"] == 0 and "팀장이 없어" in notes[1]["text"]


def test_deleting_the_division_takes_its_board_but_team_issues_stay(api: Api, tmp_path: Path):
    d, offices, _, i = split_ready(api, tmp_path)
    first = approve(api, i)["parts"][0]["issue_id"]
    api.call("DELETE", f"/api/divisions/{d['id']}", 204)
    api.call("GET", f"/api/division-issues/{i['id']}", 404)
    kept = team_issue(api, first)["issue"]
    assert (kept["office_id"], kept["parent_id"], kept["part_index"]) == (offices[0]["id"], None, None)
    other = api.call("POST", "/api/divisions", 201, json={"name": "새 본부"})
    api.call("PUT", f"/api/offices/{offices[0]['id']}/division", json={"division_id": other["id"]})
    assert post(api, other["id"])["id"] != i["id"]  # a deleted division issue's id is never given again


def test_collecting_again_only_after_the_report(api: Api, tmp_path: Path):
    _, _, _, i = split_ready(api, tmp_path)
    approve(api, i)
    r = api.c.post(f"/api/division-issues/{i['id']}/recollect", json={})
    assert r.status_code == 409 and "보고가 나온 뒤" in r.json()["detail"]
    assert detail(api, i["id"])["issue"]["status"] == "running"
