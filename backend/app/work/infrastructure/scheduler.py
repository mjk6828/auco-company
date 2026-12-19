"""⏰ The ticker: every few seconds, fire the schedules whose time has come (`FireSchedules.tick`)."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Optional

log = logging.getLogger(__name__)


class Ticker:
    def __init__(
        self, tick: Callable[[datetime], Awaitable[None]], clock: Callable[[], datetime], every: float
    ) -> None:
        self.tick, self.clock, self.every = tick, clock, every
        self._task: Optional[asyncio.Task[None]] = None

    def start(self) -> None:
        if self.every > 0 and self._task is None:
            self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self._task is not None:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
            self._task = None

    async def _loop(self) -> None:
        while True:
            try:
                await self.tick(self.clock())
            except Exception:  # never let one bad tick end the schedules
                log.exception("schedule tick failed")
            await asyncio.sleep(self.every)
