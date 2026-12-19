import pytest

from app.shared.domain import Conflict, Invalid
from app.work.domain.task import REPORT_KINDS, REPORTED_STATUSES, LogKind, Task, TaskKind, TaskStatus


def test_assign_strips_prompt_and_defaults_to_order():
    t = Task.assign(1, 2, "  일해줘  ")
    assert (t.prompt, t.kind, t.status) == ("일해줘", TaskKind.ORDER, TaskStatus.QUEUED)


def test_assign_rejects_empty_prompt():
    with pytest.raises(Invalid):
        Task.assign(1, 2, "   ")


def test_lifecycle_done():
    t = Task.assign(1, 2, "x")
    t.start()
    assert t.status is TaskStatus.RUNNING and t.started_at
    t.complete("결과", 0.01)
    assert (t.status, t.result, t.cost_usd) == (TaskStatus.DONE, "결과", 0.01)
    assert t.finished_at and not t.is_active


def test_cannot_complete_or_fail_before_start():
    t = Task.assign(1, 2, "x")
    with pytest.raises(Conflict):
        t.complete("r", None)
    with pytest.raises(Conflict):
        t.fail("r")


def test_cannot_start_twice():
    t = Task.assign(1, 2, "x")
    t.start()
    with pytest.raises(Conflict):
        t.start()


@pytest.mark.parametrize("started", [False, True])
def test_cancel_queued_or_running(started):
    t = Task.assign(1, 2, "x")
    if started:
        t.start()
    t.cancel()
    assert t.status is TaskStatus.CANCELLED


def test_cancel_finished_task_conflicts():
    t = Task.assign(1, 2, "x")
    t.start()
    t.complete(None, None)
    with pytest.raises(Conflict):
        t.cancel()


def test_new_logs_are_pulled_once():
    t = Task.assign(1, 2, "x")
    t.log(LogKind.TEXT, "a")
    t.log(LogKind.TOOL, "b")
    assert [e.summary for e in t.pull_new_logs()] == ["a", "b"]
    assert t.pull_new_logs() == []


def test_report_box_takes_the_leads_final_reports_that_ended():
    assert set(REPORTED_STATUSES) == {TaskStatus.DONE, TaskStatus.FAILED}
    assert REPORT_KINDS == (TaskKind.REPORT, TaskKind.DIVISION_REPORT)  # 🏢 the head's division report too
