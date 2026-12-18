def test_routine_runs_once_at_a_time(api, runner):
    runner.hold = True
    e = api.hire(api.office()["id"], routine="  점검해줘 ")
    t = api.call("POST", f"/api/employees/{e['id']}/routine", 201)
    assert (t["kind"], t["prompt"]) == ("routine", "점검해줘")
    api.call("POST", f"/api/employees/{e['id']}/routine", 409)
    api.wait_running(t["id"])
    api.release(t["id"])
    api.wait_status(e["id"], t["id"], "done")
    api.call("POST", f"/api/employees/{e['id']}/routine", 201)  # free again


def test_routine_errors(api):
    e = api.hire(api.office()["id"])
    api.call("POST", f"/api/employees/{e['id']}/routine", 400)  # no routine written
    api.call("POST", "/api/employees/999/routine", 404)
    api.call("POST", "/api/offices/999/routine", 404)


def test_morning_starts_only_free_employees_with_a_routine(api, runner):
    runner.hold = True
    o = api.office()
    busy = api.hire(o["id"], "바쁨", routine="점검")
    empty = api.hire(o["id"], "빈칸")
    free = api.hire(o["id"], "한가", routine="정리")
    order = api.order(busy["id"])
    api.wait_running(order["id"])

    r = api.call("POST", f"/api/offices/{o['id']}/routine")
    assert [t["employee_id"] for t in r["started"]] == [free["id"]]
    assert {s["employee_id"] for s in r["skipped"]} == {busy["id"], empty["id"]}
    assert all(s["reason"] for s in r["skipped"])

    again = api.call("POST", f"/api/offices/{o['id']}/routine")
    assert again["started"] == []
