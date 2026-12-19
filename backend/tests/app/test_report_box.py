"""📥 보고함: the office's finished work, newest first, across everyone (meeting talk and cancelled work left out)."""

from app.work.domain.ports import AgentEnd, AgentOutcome, AgentRequest

from ..conftest import Api
from .test_issue_meeting import issue, plan_for, script, team, wait_issue


def reports(api: Api, office_id: int, **params: int) -> list[dict]:
    return api.call("GET", f"/api/offices/{office_id}/reports", params=params)


def test_finished_work_of_everyone_shows_up_newest_first(api: Api):
    def outcome(r: AgentRequest) -> AgentOutcome:
        if "망한" in r.prompt:
            return AgentOutcome(AgentEnd.FAILED, result="권한이 없어요", session_id="s")
        return AgentOutcome(AgentEnd.DONE, result=f"보고: {r.prompt}", cost_usd=0.01, session_id="s")

    api.runner.outcome = outcome
    o = api.office()
    tori, momo = api.hire(o["id"], "토리"), api.hire(o["id"], "모모")
    first = api.order(tori["id"], "README 정리")
    api.wait_status(tori["id"], first["id"], "done")
    second = api.order(momo["id"], "망한 일")
    api.wait_status(momo["id"], second["id"], "failed")

    got = reports(api, o["id"])
    assert [(t["id"], t["employee_id"], t["status"]) for t in got] == [
        (second["id"], momo["id"], "failed"),
        (first["id"], tori["id"], "done"),
    ]
    assert got[1]["result"] == "보고: README 정리" and got[1]["prompt"] == "README 정리"
    assert [t["id"] for t in reports(api, o["id"], limit=1)] == [second["id"]]


def test_unfinished_cancelled_and_other_offices_work_stay_out(api: Api):
    api.runner.hold = True
    o, other = api.office("A"), api.office("B")
    e, stranger = api.hire(o["id"]), api.hire(other["id"], "모모")
    running = api.order(e["id"], "오래 걸리는 일")
    api.wait_running(running["id"])
    waiting = api.order(e["id"], "기다리는 일")
    api.call("POST", f"/api/tasks/{waiting['id']}/cancel")
    api.wait_status(e["id"], waiting["id"], "cancelled")
    elsewhere = api.order(stranger["id"], "다른 팀 일")
    api.wait_running(elsewhere["id"])
    assert reports(api, o["id"]) == []

    api.release(running["id"])
    api.wait_status(e["id"], running["id"], "done")
    assert [t["id"] for t in reports(api, o["id"])] == [running["id"]]
    api.release(elsewhere["id"])


def test_meeting_turns_are_talk_not_reports(api: Api):
    office, lead, (tori,) = team(api, 1)
    api.runner.outcome = script([tori["id"]], plan_for(tori["id"]))
    i = issue(api, office["id"])
    api.call("POST", f"/api/issues/{i['id']}/start", json={})
    d = wait_issue(api, i["id"], "planned")
    assert {t["kind"] for t in d["tasks"]} == {"meeting_open", "meeting_opinion", "meeting_close"}
    assert reports(api, office["id"]) == []


def test_limit_is_kept_in_range(api: Api):
    o = api.office()
    e = api.hire(o["id"])
    t = api.order(e["id"])
    api.wait_status(e["id"], t["id"], "done")
    assert len(reports(api, o["id"], limit=0)) == 1  # at least one
    assert len(reports(api, o["id"], limit=10_000)) == 1
