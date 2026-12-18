"""AsyncioApprovalWaiter: several callers can wait on one request (the agent asked again while still waiting)."""

from __future__ import annotations

import asyncio

from app.work.infrastructure.approvals import AsyncioApprovalWaiter


def test_one_caller_leaving_does_not_stop_the_other_hearing_the_decision():
    async def scenario() -> bool:
        w = AsyncioApprovalWaiter()
        w.open(7)
        w.open(7)
        staying = asyncio.create_task(w.wait(7, 1))
        await asyncio.sleep(0)  # it is now waiting
        w.discard(7)  # the first caller gave up (its call was dropped)
        w.wake(7)
        return await staying

    assert asyncio.run(scenario()) is True


def test_nothing_stays_behind_after_the_last_caller():
    w = AsyncioApprovalWaiter()
    w.open(7)
    w.open(7)
    w.discard(7)
    w.discard(7)
    assert w._events == {} and w._waiting == {}


def test_waiting_without_a_decision_times_out():
    w = AsyncioApprovalWaiter()
    w.open(1)
    assert asyncio.run(w.wait(1, 0.01)) is False
