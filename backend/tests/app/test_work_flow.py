"""Orders through the whole app (real wiring, temp SQLite), with a fake agent instead of claude."""

from app.work.domain.ports import AgentEnd, AgentOutcome


def test_order_runs_to_done_and_employee_returns_to_idle(api):
    o = api.office()
    e = api.hire(o["id"])
    t = api.order(e["id"], "README 읽어줘")
    assert (t["status"], t["kind"]) == ("queued", "order")

    done = api.wait_status(e["id"], t["id"], "done")
    assert done["result"] == "보고: README 읽어줘"
    assert done["cost_usd"] == 0.01
    logs = api.logs(t["id"])
    assert "Read: README.md" in logs and "작업 중: README 읽어줘" in logs
    api.wait(lambda: api.employee(o["id"], e["id"])["status"] == "idle", "employee idle")
    assert api.employee(o["id"], e["id"])["session_id"] == f"s-{t['id']}"


def test_agent_gets_workdir_model_permission_and_system_prompt(api):
    o = api.office("기획팀")
    e = api.hire(o["id"], model="sonnet", permission_mode="plan", persona="꼼꼼하게")
    t = api.order(e["id"])
    api.wait_status(e["id"], t["id"], "done")
    req = api.runner.requests[-1]
    assert (req.workdir, req.model, req.permission_mode) == (str(api.workdir), "sonnet", "plan")
    assert "꼼꼼하게" in req.system_prompt and req.resume_session is None


def test_next_order_resumes_the_session_unless_fresh(api):
    e = api.hire(api.office()["id"])
    first = api.order(e["id"])
    api.wait_status(e["id"], first["id"], "done")

    second = api.order(e["id"])
    api.wait_status(e["id"], second["id"], "done")
    assert api.runner.requests[-1].resume_session == f"s-{first['id']}"

    third = api.order(e["id"], fresh_session=True)
    api.wait_status(e["id"], third["id"], "done")
    assert api.runner.requests[-1].resume_session is None


def test_lost_session_falls_back_to_a_new_one(api):
    e = api.hire(api.office()["id"])
    first = api.order(e["id"])
    api.wait_status(e["id"], first["id"], "done")
    api.runner.lost_sessions.add(f"s-{first['id']}")

    second = api.order(e["id"])
    api.wait_status(e["id"], second["id"], "done")
    tries = [r.resume_session for r in api.runner.requests if r.task_id == second["id"]]
    assert tries == [f"s-{first['id']}", None]
    assert any("새 세션" in line for line in api.logs(second["id"]))


def test_failed_result_marks_task_failed_and_employee_error(api, runner):
    runner.outcome = lambda r: AgentOutcome(AgentEnd.FAILED, result="권한이 없어요", session_id="s")
    o = api.office()
    e = api.hire(o["id"])
    t = api.order(e["id"])
    failed = api.wait_status(e["id"], t["id"], "failed")
    assert "권한이 없어요" in (failed["result"] or "")
    api.wait(lambda: api.employee(o["id"], e["id"])["status"] == "error", "employee error face")


def test_crash_without_result_fails(api, runner):
    runner.outcome = lambda r: AgentOutcome(AgentEnd.CRASHED, error="exit 1")
    e = api.hire(api.office()["id"])
    t = api.order(e["id"])
    assert "exit 1" in (api.wait_status(e["id"], t["id"], "failed")["result"] or "")


def test_missing_cli_fails_without_running(api, runner):
    runner.is_available = False
    e = api.hire(api.office()["id"])
    t = api.order(e["id"])
    api.wait_status(e["id"], t["id"], "failed")
    assert runner.requests == []


def test_deleted_workdir_fails_the_task(api):
    o = api.office()
    e = api.hire(o["id"])
    api.workdir.rmdir()
    t = api.order(e["id"])
    api.wait_status(e["id"], t["id"], "failed")
    assert any("작업 폴더" in line for line in api.logs(t["id"]))


def test_one_employee_works_one_task_at_a_time(api, runner):
    runner.hold = True
    e = api.hire(api.office()["id"])
    a, b = api.order(e["id"], "첫째"), api.order(e["id"], "둘째")
    api.wait_running(a["id"])
    assert api.task(e["id"], b["id"])["status"] == "queued"
    api.release(a["id"])
    api.wait_running(b["id"])
    api.release(b["id"])
    api.wait_status(e["id"], b["id"], "done")


def test_cancel_running_and_queued_then_cancel_again_conflicts(api, runner):
    runner.hold = True
    o = api.office()
    e = api.hire(o["id"])
    a, b = api.order(e["id"]), api.order(e["id"])
    api.wait_running(a["id"])

    api.call("POST", f"/api/tasks/{b['id']}/cancel")
    assert api.task(e["id"], b["id"])["status"] == "cancelled"
    api.call("POST", f"/api/tasks/{a['id']}/cancel")
    api.wait_status(e["id"], a["id"], "cancelled")
    api.call("POST", f"/api/tasks/{a['id']}/cancel", 409)
    api.wait(lambda: api.employee(o["id"], e["id"])["status"] == "idle", "employee idle after cancel")
    assert b["id"] not in [r.task_id for r in runner.requests]  # the cancelled queued task never ran


def test_orders_are_validated(api):
    e = api.hire(api.office()["id"])
    api.call("POST", f"/api/employees/{e['id']}/tasks", 400, json={"prompt": "   "})
    api.call("POST", "/api/employees/999/tasks", 404, json={"prompt": "x"})
    api.call("POST", "/api/tasks/999/cancel", 404)


def test_cancelled_run_still_keeps_its_session(api, runner):
    runner.hold = True
    o = api.office()
    e = api.hire(o["id"])
    t = api.order(e["id"])
    api.wait_running(t["id"])
    api.call("POST", f"/api/tasks/{t['id']}/cancel")
    api.wait_status(e["id"], t["id"], "cancelled")
    # the outcome of a cancelled run has no session id: only the early announcement saved it
    api.wait(lambda: api.employee(o["id"], e["id"])["session_id"] == f"s-{t['id']}", "session remembered")


def test_cancel_while_the_process_is_still_starting_conflicts(api, runner):
    runner.hold = True
    e = api.hire(api.office()["id"])
    t = api.order(e["id"])
    api.wait_running(t["id"])
    runner.refuse_cancel = True
    api.call("POST", f"/api/tasks/{t['id']}/cancel", 409)
    runner.refuse_cancel = False
    api.release(t["id"])
    api.wait_status(e["id"], t["id"], "done")


def test_final_report_is_logged_once(api, runner):
    e = api.hire(api.office()["id"])
    t = api.order(e["id"], "보고서")
    api.wait_status(e["id"], t["id"], "done")
    assert api.logs(t["id"]).count("보고: 보고서") == 1

    # when the report equals the last thing the agent said, the diary says "done" instead of repeating it
    runner.outcome = lambda r: AgentOutcome(AgentEnd.DONE, result=f"작업 중: {r.prompt}", session_id="s")
    t2 = api.order(e["id"], "같은 말")
    api.wait_status(e["id"], t2["id"], "done")
    logs = api.logs(t2["id"])
    assert logs.count("작업 중: 같은 말") == 1 and logs[-1] == "업무 완료!"


def test_failed_run_keeps_its_cost(api, runner):
    runner.outcome = lambda r: AgentOutcome(AgentEnd.FAILED, result="실패", cost_usd=0.5, session_id="s")
    e = api.hire(api.office()["id"])
    t = api.order(e["id"])
    assert api.wait_status(e["id"], t["id"], "failed")["cost_usd"] == 0.5


def test_the_offices_work_memo_goes_into_every_work_tasks_system_prompt(api):
    o = api.office("블로그팀")
    assert (o["icon"], o["brief"]) == ("🏠", "")
    o = api.call("PATCH", f"/api/offices/{o['id']}", json={"icon": "✍️", "brief": "반말 금지\n1,500자 안팎"})
    assert (o["icon"], o["brief"]) == ("✍️", "반말 금지\n1,500자 안팎")
    e = api.hire(o["id"])
    t = api.order(e["id"])
    api.wait_status(e["id"], t["id"], "done")
    prompt = api.runner.requests[-1].system_prompt
    assert "standing rules" in prompt and "반말 금지\n1,500자 안팎" in prompt
    assert "반말" not in api.runner.requests[-1].prompt  # the memo is not mixed into the order itself


def test_office_icon_and_memo_are_checked(api):
    o = api.office()
    api.call("PATCH", f"/api/offices/{o['id']}", 400, json={"icon": "abc"})
    api.call("PATCH", f"/api/offices/{o['id']}", 400, json={"brief": "가" * 1001})
    made = api.call(
        "POST", "/api/offices", 201, json={"name": "영상팀", "workdir": str(api.workdir), "icon": "📺", "brief": "짧게"}
    )
    assert (made["icon"], made["brief"]) == ("📺", "짧게")


def test_hiring_with_an_access_kit_sets_the_mode_and_allow_list_and_the_agent_gets_them(api):
    kits = api.call("GET", "/api/access")
    assert [k["key"] for k in kits] == ["research", "write", "develop"]
    assert all(k["permission_mode"] != "bypassPermissions" for k in kits)
    o = api.office()
    writer = api.hire(o["id"], "몽글", access="write", permission_mode="bypassPermissions")  # the kit wins
    assert (writer["permission_mode"], writer["allowed_tools"]) == ("acceptEdits", ["WebSearch"])
    t = api.order(writer["id"])
    api.wait_status(writer["id"], t["id"], "done")
    req = api.runner.requests[-1]
    assert (req.permission_mode, list(req.allowed_tools)) == ("acceptEdits", ["WebSearch"])
    dev = api.hire(o["id"], "토리", access="develop")
    assert (dev["permission_mode"], dev["allowed_tools"]) == ("default", [])
    api.call("POST", f"/api/offices/{o['id']}/employees", 400, json={"name": "x", "role": "y", "access": "admin"})
