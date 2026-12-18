"""Domain service: where each item of an approved plan stands, from the tasks made for it."""

from __future__ import annotations

from enum import Enum
from typing import Optional

from .issue import Plan
from .task import TaskStatus


class ItemState(str, Enum):
    WAITING = "waiting"  # an earlier item it comes after is not done yet
    READY = "ready"  # may start now (no task yet)
    RUNNING = "running"  # its task waits in the queue or runs
    DONE = "done"
    FAILED = "failed"  # failed or cancelled
    SKIPPED = "skipped"  # never ran: an item it comes after did not finish, or its assignee left

    @property
    def is_final(self) -> bool:
        return self in (ItemState.DONE, ItemState.FAILED, ItemState.SKIPPED)


def progress(plan: Plan, tasks: dict[int, TaskStatus], present: set[int]) -> list[ItemState]:
    """`tasks`: plan index → status of the task made for it. `present`: who still works in the office."""
    states: list[ItemState] = []
    for i, item in enumerate(plan.items):
        status: Optional[TaskStatus] = tasks.get(i)
        before = [states[a] for a in item.after]  # `after` only names earlier items (checked by Plan.parse)
        if status is TaskStatus.DONE:
            states.append(ItemState.DONE)
        elif status in (TaskStatus.FAILED, TaskStatus.CANCELLED):
            states.append(ItemState.FAILED)
        elif status is not None:
            states.append(ItemState.RUNNING)
        elif any(s in (ItemState.FAILED, ItemState.SKIPPED) for s in before) or item.assignee_id not in present:
            states.append(ItemState.SKIPPED)
        elif all(s is ItemState.DONE for s in before):
            states.append(ItemState.READY)
        else:
            states.append(ItemState.WAITING)
    return states
