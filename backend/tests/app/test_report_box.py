"""📥 보고함: the lead's final reports (an issue's or a workflow run's end), newest first."""

from app.work.domain.ports import AgentEnd, AgentOutcome, AgentRequest

from ..conftest import Api
from .test_issue_meeting import plan_for, wait_issue
from .test_issue_plan import approve, planned
from .test_workflow_flow import answer, diamond, run, save, setup, wait_run


def reports(api: Api, office_id: int, **params: int) -> list[dict]:
    return api.call("GET", f"/api/offices/{office_id}/reports", params=params)


def lead_of(api: Api, office_id: int, name: str = "하나") -> dict:
    lead = api.hire(office_id, name)
    api.call("POST", f"/api/employees/{lead['id']}/lead", json={"lead": True})
    return lead


def node_runs(fail: set[str] | None = None):  # type: ignore[no-untyped-def]
    """Nodes as in the workflow tests; the final report answers with its first line in the report form."""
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


def test_a_finished_run_gets_the_leads_final_report(api: Api):
    api.runner.outcome = node_runs()
    office, people = setup(api)
    lead = lead_of(api, office["id"], "레오")
    wf = save(api, office, diamond(people))
    r = run(api, wf, 주제="날씨")
    wait_run(api, r["id"], "done")
    api.wait(lambda: len(reports(api, office["id"])) == 1, "the run's final report")
    (got,) = reports(api, office["id"])
    assert (got["kind"], got["employee_id"], got["run_id"], got["node_id"]) == ("report", lead["id"], r["id"], None)
    assert got["result"].startswith("[완료] 주간 점검")
    req = next(x for x in api.runner.requests if "Write the report" in x.prompt)
    assert '"보고서"' in req.prompt and "[완료]" in req.prompt
    assert '<result kind="what they reported">\n날씨 조사 했어요\n</result>' in req.prompt  # results: data blocks
    assert "4. 두부 (after 2, 3)" in req.prompt  # the join, after both branches
    assert req.resume_session is None and not req.persist_session and "Bash" in req.disallowed_tools
    d = api.call("GET", f"/api/runs/{r['id']}")
    assert d["run"]["status"] == "done"  # the report does not move the run
    assert sorted(t["node_id"] or "-" for t in d["tasks"]) == ["-", "a", "b", "c", "d"]


def test_a_run_finished_by_handing_off_gets_its_report_once(api: Api):
    api.runner.outcome = node_runs()
    office, people = setup(api)
    lead_of(api, office["id"], "레오")
    body = diamond(people)
    body["nodes"][3]["confirm"] = True  # the last node waits for the owner
    r = run(api, save(api, office, body), 주제="날씨")
    wait_run(api, r["id"], "waiting")
    assert reports(api, office["id"]) == []
    api.call("POST", f"/api/runs/{r['id']}/nodes/d/hand-off")
    api.wait(lambda: len(reports(api, office["id"])) == 1, "the report after the hand-off")
    assert sum("Write the report" in x.prompt for x in api.runner.requests) == 1


def test_no_lead_waiting_or_failed_runs_make_no_report(api: Api):
    api.runner.outcome = node_runs(fail={"b 일"})
    office, people = setup(api)
    lead_of(api, office["id"], "레오")
    wf = save(api, office, diamond(people))
    wait_run(api, run(api, wf, 주제="날씨")["id"], "failed")  # failed: can still run again, so not the end
    api.runner.outcome = node_runs()
    w = run(api, save(api, office, diamond(people, b=True)), 주제="날씨")
    wait_run(api, w["id"], "waiting")
    assert reports(api, office["id"]) == []
    other, crew = setup(api)
    done = run(api, save(api, other, diamond(crew)), 주제="날씨")
    wait_run(api, done["id"], "done")  # an office without a lead
    assert all("Write the report" not in x.prompt for x in api.runner.requests)


def test_limit_is_kept_in_range(api: Api):
    office, lead, (tori, momo), i = planned(api, lambda m: plan_for(m[0]["id"]))
    approve(api, i["id"])
    wait_issue(api, i["id"], "review")
    assert len(reports(api, office["id"], limit=0)) == 1  # at least one
    assert len(reports(api, office["id"], limit=10_000)) == 1
