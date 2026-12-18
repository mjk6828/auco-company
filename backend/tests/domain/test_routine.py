import pytest

from app.shared.domain import Conflict, Invalid
from app.work.domain.ports import Member
from app.work.domain.routine import BUSY, NO_ROUTINE, ROUTINE_RUNNING, ensure_routine_can_start, why_not_join_morning
from app.work.domain.task import Task, TaskKind


def member(routine="점검"):
    return Member(
        id=1,
        office_id=1,
        name="토리",
        role="QA",
        persona="",
        model="haiku",
        permission_mode="acceptEdits",
        session_id=None,
        routine=routine,
    )


ORDER = Task.assign(1, 1, "지시")
ROUTINE = Task.assign(1, 1, "점검", TaskKind.ROUTINE)


def test_single_routine_rules():
    ensure_routine_can_start(member(), [])
    ensure_routine_can_start(member(), [ORDER])  # queues behind other orders
    with pytest.raises(Invalid):
        ensure_routine_can_start(member("  "), [])
    with pytest.raises(Conflict):
        ensure_routine_can_start(member(), [ROUTINE])


@pytest.mark.parametrize(
    "routine,active,reason",
    [("점검", [], None), ("", [], NO_ROUTINE), ("점검", [ROUTINE], ROUTINE_RUNNING), ("점검", [ORDER], BUSY)],
)
def test_morning_skip_reasons(routine, active, reason):
    assert why_not_join_morning(member(routine), active) == reason
