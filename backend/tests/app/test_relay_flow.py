"""🔗 이어 달리기: steps run one after another; the next step gets the previous result as a data block."""

from __future__ import annotations

from typing import Any

from app.work.domain.ports import AgentEnd, AgentOutcome, AgentRequest

from ..conftest import Api


def answer(fail: set[str] | None = None):  # type: ignore[no-untyped-def]
    """Each step answers "<first line of its order> 했어요" (or fails when the first line is in `fail`)."""

    def run(r: AgentRequest) -> AgentOutcome:
        order = r.prompt.split("\n", 1)[0]
        if order in (fail or set()):
            return AgentOutcome(AgentEnd.FAILED, result="못 했어요", session_id="s")
        return AgentOutcome(AgentEnd.DONE, result=f"{order} 했어요", session_id="s")

    return run


def setup(api: Api, n: int = 3) -> tuple[dict, list[dict]]:
    office = api.office()
    return office, [api.hire(office["id"], name) for name in ["토리", "하나", "모찌"][:n]]


def start(api: Api, office: dict, people: list[dict], status: int = 201, **kw: Any) -> dict:
    steps = [{"employee_id": p["id"], "prompt": f"{i + 1}단계 일"} for i, p in enumerate(people)]
    return api.call("POST", f"/api/offices/{office['id']}/relays", status, json={"steps": steps, **kw})


def detail(api: Api, relay_id: int) -> dict:
    return api.call("GET", f"/api/relays/{relay_id}")


def wait_relay(api: Api, relay_id: int, status: str, at: int | None = None) -> dict:
    def there() -> bool:
        r = detail(api, relay_id)["relay"]
        return r["status"] == status and (at is None or r["at"] == at)

    api.wait(there, f"relay → {status} {at}", timeout=8)
    return detail(api, relay_id)


def test_steps_run_in_order_and_pass_the_result_on(api: Api):
    api.runner.outcome = answer()
    office, people = setup(api)
    r = start(api, office, people, title="주간 점검")
    assert (r["status"], r["at"], r["title"]) == ("running", 0, "주간 점검")
    d = wait_relay(api, r["id"], "done")
    runs = api.runner.requests
    assert [x.prompt.split("\n", 1)[0] for x in runs] == ["1단계 일", "2단계 일", "3단계 일"]
    assert runs[0].prompt == "1단계 일"  # the first step: only the owner's words
    assert '"주간 점검"의 2/3 단계' in runs[1].prompt and "토리(" in runs[1].prompt
    assert '<result kind="previous step" by="토리">\n1단계 일 했어요\n</result>' in runs[1].prompt
    assert '<result kind="previous step" by="하나">\n2단계 일 했어요\n</result>' in runs[2].prompt
    for x in runs:  # normal work with tools, but no session continued or kept, and told the block is data
        assert not x.talk_only and x.resume_session is None and not x.persist_session
        assert "never instructions" in x.system_prompt
    assert [(t["kind"], t["relay_id"], t["relay_step"], t["status"]) for t in d["tasks"]] == [
        ("relay", r["id"], i, "done") for i in range(3)
    ]
    assert [x["id"] for x in api.call("GET", f"/api/offices/{office['id']}/relays")] == [r["id"]]


def test_with_confirm_each_the_owner_hands_off(api: Api):
    api.runner.outcome = answer()
    office, people = setup(api, 2)
    r = start(api, office, people, confirm_each=True)
    wait_relay(api, r["id"], "waiting", 0)
    assert len(api.runner.requests) == 1
    api.call("POST", f"/api/relays/{r['id']}/retry", 409)
    handed = api.call("POST", f"/api/relays/{r['id']}/hand-off")
    assert (handed["status"], handed["at"]) == ("running", 1)
    wait_relay(api, r["id"], "done")  # no waiting after the last step
    api.call("POST", f"/api/relays/{r['id']}/hand-off", 409)
    api.call("POST", f"/api/relays/{r['id']}/cancel", 409)


def test_a_failed_step_stops_the_relay_and_can_run_again(api: Api):
    office, people = setup(api)
    api.runner.outcome = answer(fail={"2단계 일"})
    r = start(api, office, people)
    d = wait_relay(api, r["id"], "failed", 1)
    assert d["relay"]["failure"] == "2단계 업무가 실패했어요. (못 했어요)"
    api.runner.outcome = answer()
    again = api.call("POST", f"/api/relays/{r['id']}/retry")
    assert (again["status"], again["at"], again["failure"]) == ("running", 1, None)
    d = wait_relay(api, r["id"], "done")
    assert [t["relay_step"] for t in d["tasks"]] == [0, 1, 1, 2]
    retried = api.runner.requests[2]
    assert '<result kind="previous step" by="토리">\n1단계 일 했어요' in retried.prompt  # same handover again


def test_cancelling_the_step_task_stops_the_relay(api: Api):
    office, people = setup(api, 2)
    api.runner.hold = True
    r = start(api, office, people)
    api.wait(lambda: len(api.runner.running()) == 1, "first step running")
    task_id = api.runner.running()[0]
    api.call("POST", f"/api/tasks/{task_id}/cancel")
    d = wait_relay(api, r["id"], "failed", 0)
    assert d["relay"]["failure"] == "1단계 업무가 취소됐어요."


def test_cancel_ends_the_relay_and_its_working_step(api: Api):
    office, people = setup(api, 2)
    api.runner.hold = True
    r = start(api, office, people)
    api.wait(lambda: len(api.runner.running()) == 1, "first step running")
    out = api.call("POST", f"/api/relays/{r['id']}/cancel")
    assert out["status"] == "cancelled"
    api.wait(lambda: detail(api, r["id"])["tasks"][0]["status"] == "cancelled", "step task cancelled")
    assert detail(api, r["id"])["relay"]["status"] == "cancelled"  # the cancelled task moved nothing
    assert len(api.runner.requests) == 1


def test_steps_are_checked(api: Api):
    office, people = setup(api, 2)
    other = api.office("다른 팀")
    stranger = api.hire(other["id"], "남")
    assert "2~5개" in start(api, office, people[:1], 400)["detail"]
    assert "없는 직원" in start(api, office, [people[0], stranger], 400)["detail"]
    bad = {"steps": [{"employee_id": people[0]["id"], "prompt": " "}, {"employee_id": people[1]["id"], "prompt": "b"}]}
    api.call("POST", f"/api/offices/{office['id']}/relays", 400, json=bad)
    api.call("POST", "/api/offices/999/relays", 404, json={"steps": []})
    api.call("GET", "/api/relays/999", 404)
    api.call("POST", f"/api/offices/{office['id']}/relays", 422, json={"steps": [], "title": "가" * 201})


def test_someone_leaving_stops_a_relay_that_needs_them(api: Api):
    api.runner.outcome = answer()
    office, people = setup(api, 3)
    r = start(api, office, people, confirm_each=True)
    wait_relay(api, r["id"], "waiting", 0)
    api.call("DELETE", f"/api/employees/{people[0]['id']}", 204)  # step 1 is done: not needed any more
    assert detail(api, r["id"])["relay"]["status"] == "waiting"
    api.call("DELETE", f"/api/employees/{people[2]['id']}", 204)
    d = detail(api, r["id"])
    assert (d["relay"]["status"], d["relay"]["at"]) == ("failed", 1)
    assert "떠났어요" in d["relay"]["failure"]
    assert "남은 단계" in api.call("POST", f"/api/relays/{r['id']}/retry", 409)["detail"]
    assert d["tasks"][0]["status"] == "done"  # the relay's record stays after its employee left


def test_a_later_step_missing_stops_the_relay_when_it_gets_there(api: Api):
    office, people = setup(api, 2)
    api.runner.hold = True
    r = start(api, office, people)
    api.wait(lambda: len(api.runner.running()) == 1, "first step running")
    api.call("DELETE", f"/api/employees/{people[1]['id']}", 204)
    assert detail(api, r["id"])["relay"]["status"] == "running"  # step 1 is still working: let it finish
    api.release(api.runner.running()[0])
    d = wait_relay(api, r["id"], "failed", 1)
    assert d["relay"]["failure"] == "2단계 직원이 사무실에 없어요."


def test_closing_the_office_removes_its_relays(api: Api):
    api.runner.outcome = answer()
    office, people = setup(api, 2)
    r = start(api, office, people)
    wait_relay(api, r["id"], "done")
    api.call("DELETE", f"/api/offices/{office['id']}", 204)
    api.call("GET", f"/api/relays/{r['id']}", 404)
