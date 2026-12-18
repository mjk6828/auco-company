"""RunTask edge cases that the HTTP API cannot easily reach."""

import asyncio

from app.shared.events import EventBus
from app.work.application.use_cases import RunTask
from app.work.domain.events import TaskChanged
from app.work.domain.task import Task, TaskStatus
from app.work.infrastructure.tokens import InMemoryRunTokens

from ..fakes import FakeRunner


class OneTaskRepo:
    def __init__(self, task: Task) -> None:
        self.task, self.saved = task, []

    def get(self, task_id: int):  # type: ignore[no-untyped-def]
        return self.task if task_id == self.task.id else None

    def save(self, task: Task) -> list:
        self.saved.append(task.status)
        return []


class Nobody:
    def find(self, _id: int) -> None:
        return None


def test_queued_task_of_someone_who_left_is_closed_not_left_waiting():
    task = Task.assign(1, 99, "주인 없는 업무")
    task.id = 7
    repo, runner, bus, seen = OneTaskRepo(task), FakeRunner(), EventBus(), []

    async def on_change(ev: TaskChanged) -> None:
        seen.append(ev.task.status)

    bus.subscribe(TaskChanged, on_change)
    asyncio.run(RunTask(repo, Nobody(), Nobody(), runner, bus, InMemoryRunTokens())(7))  # type: ignore[arg-type]
    assert task.status is TaskStatus.CANCELLED
    assert repo.saved == [TaskStatus.CANCELLED] and seen == [TaskStatus.CANCELLED]
    assert runner.requests == []
