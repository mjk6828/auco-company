"""TaskQueue adapter: one asyncio queue and worker per employee."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable

RunTask = Callable[[int, bool], Awaitable[None]]


class AsyncioTaskQueue:
    def __init__(self, run_task: RunTask) -> None:
        self._run_task = run_task
        self._queues: dict[int, asyncio.Queue[tuple[int, bool]]] = {}
        self._workers: dict[int, asyncio.Task[None]] = {}

    def submit(self, employee_id: int, task_id: int, fresh_session: bool = False) -> None:
        q = self._queues.setdefault(employee_id, asyncio.Queue())
        q.put_nowait((task_id, fresh_session))
        worker = self._workers.get(employee_id)
        if worker is None or worker.done():
            self._workers[employee_id] = asyncio.get_running_loop().create_task(self._work(q))

    def forget(self, employee_id: int) -> None:
        worker = self._workers.pop(employee_id, None)
        if worker:
            worker.cancel()
        self._queues.pop(employee_id, None)

    async def shutdown(self) -> None:
        for worker in self._workers.values():
            worker.cancel()

    async def _work(self, q: asyncio.Queue[tuple[int, bool]]) -> None:
        while True:
            task_id, fresh = await q.get()
            await self._run_task(task_id, fresh)  # RunTask never raises for a single task's failure
