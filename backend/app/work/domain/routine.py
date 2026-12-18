"""Domain service: when an employee may be sent off on their default work ("▶ 기본 업무")."""

from __future__ import annotations

from typing import Optional

from ...shared.domain import Conflict, Invalid
from .ports import Member
from .task import Task, TaskKind

NO_ROUTINE = "기본 업무가 비어 있어요. 정보 수정에서 먼저 적어 주세요."
ROUTINE_RUNNING = "이미 기본 업무가 대기 중이거나 진행 중이에요."
BUSY = "다른 업무를 하고 있어요."


def ensure_routine_can_start(member: Member, active: list[Task]) -> None:
    """One employee, on request: needs a routine, and at most one routine in line at a time."""
    if not member.routine.strip():
        raise Invalid(NO_ROUTINE)
    if any(t.kind is TaskKind.ROUTINE for t in active):
        raise Conflict(ROUTINE_RUNNING)


def why_not_join_morning(member: Member, active: list[Task]) -> Optional[str]:
    """ "모두 출근": only people who are free and have a routine. Returns the reason to skip, or None."""
    if not member.routine.strip():
        return NO_ROUTINE
    if any(t.kind is TaskKind.ROUTINE for t in active):
        return ROUTINE_RUNNING
    if active:
        return BUSY
    return None
