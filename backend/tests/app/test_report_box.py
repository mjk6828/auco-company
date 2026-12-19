"""📥 보고함: the lead's final reports (an issue's or a relay's end), newest first. Other work stays in the work log."""

from app.work.domain.ports import AgentEnd, AgentOutcome, AgentRequest

from ..conftest import Api
from .test_issue_meeting import plan_for, wait_issue
from .test_issue_plan import approve, planned
from .test_relay_flow import answer, setup, start, wait_relay


def reports(api: Api, office_id: int, **params: int) -> list[dict]:
    return api.call("GET", f"/api/offices/{office_id}/reports", params=params)


def lead_of(api: Api, office_id: int, name: str = "하나") -> dict:
    lead = api.hire(office_id, name)
    api.call("POST", f"/api/employees/{lead['id']}/lead", json={"lead": True})
    return lead


def relay_runs(fail: set[str] | None = None):  # type: ignore[no-untyped-def]
    """Steps as in the relay tests; the final report answers with its first line in the report form."""
    step = answer(fail)

    def run(r: AgentRequest) -> AgentOutcome:
        if "Write the report" in r.prompt:
            return AgentOutcome(AgentEnd.DONE, result="[완료] 주간 점검 — 다 됐어요\n결론", session_id="lead")
        return step(r)

    return run


def test_plain_orders_stay_out_of_the_box(api: Api):
    o = api.office()
    e = api.hire(o["id"])
    t = api.order(e["id"], "README 정리")
    api.wait_status(e["id"], t["id"], "done")
    assert reports(api, o["id"]) == []


def test_the_issue_report_goes_in_and_says_how_it_went(api: Api):
    office, lead, (tori, momo), i = planned(api, lambda m: plan_for(m[0]["id"], m[1]["id"]))
    approve(api, i["id"])
    wait_issue(api, i["id"], "review")
    got = reports(api, office["id"])
    assert [(t["kind"], t["employee_id"], t["issue_id"], t["result"]) for t in got] == [
        ("report", lead["id"], i["id"], "보고: 다 했어요")
    ]
    prompt = next(r.prompt for r in api.runner.requests if "Write the report" in r.prompt)
    assert "[완료]" in prompt and "■ 사용자가 할 일" in prompt  # status word is ours: every item ended


def test_a_finished_relay_gets_the_leads_final_report(api: Api):
    api.runner.outcome = relay_runs()
    office, people = setup(api, 2)
    lead = lead_of(api, office["id"], "레오")
    r = start(api, office, people, title="주간 점검")
    wait_relay(api, r["id"], "done")
    api.wait(lambda: len(reports(api, office["id"])) == 1, "the relay's final report")
    (got,) = reports(api, office["id"])
    assert (got["kind"], got["employee_id"], got["relay_id"], got["relay_step"]) == (
        "report",
        lead["id"],
        r["id"],
        None,
    )
    assert got["result"].startswith("[완료] 주간 점검")
    run = next(x for x in api.runner.requests if "Write the report" in x.prompt)
    assert '"주간 점검"' in run.prompt and "[완료]" in run.prompt
    assert '<result kind="what they reported">\n1단계 일 했어요\n</result>' in run.prompt  # results: data blocks
    assert run.resume_session is None and not run.persist_session and "Bash" in run.disallowed_tools
    d = api.call("GET", f"/api/relays/{r['id']}")
    assert d["relay"]["status"] == "done"  # the report does not move the relay
    assert [t["relay_step"] for t in d["tasks"]] == [0, 1, None]


def test_no_lead_waiting_or_failed_relays_make_no_report(api: Api):
    api.runner.outcome = relay_runs(fail={"2단계 일"})
    office, people = setup(api, 2)
    lead_of(api, office["id"], "레오")
    r = start(api, office, people)
    wait_relay(api, r["id"], "failed")  # failed: can still run again from that step, so not the end
    api.runner.outcome = relay_runs()
    w = start(api, office, people, confirm_each=True)
    wait_relay(api, w["id"], "waiting")
    assert reports(api, office["id"]) == []
    api.runner.outcome = relay_runs()
    other, crew = setup(api, 2)
    done = start(api, other, crew)
    wait_relay(api, done["id"], "done")  # an office without a lead
    assert all("Write the report" not in x.prompt for x in api.runner.requests)


def test_limit_is_kept_in_range(api: Api):
    office, lead, (tori, momo), i = planned(api, lambda m: plan_for(m[0]["id"]))
    approve(api, i["id"])
    wait_issue(api, i["id"], "review")
    assert len(reports(api, office["id"], limit=0)) == 1  # at least one
    assert len(reports(api, office["id"], limit=10_000)) == 1
