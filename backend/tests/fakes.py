"""Test doubles. Nothing here ever starts the real claude CLI."""

from __future__ import annotations

import asyncio
import threading
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Optional

from app.work.domain.ports import AgentEnd, AgentInfo, AgentOutcome, AgentOutput, AgentRequest
from app.work.domain.task import LogKind


@dataclass
class FakeRunner:
    """An AgentRunner whose behaviour each test sets up.

    - `outcome(request)` decides how a run ends (default: DONE with a report).
    - `hold=True` keeps every run going until `cancel()` or `release()`, to test cancelling and queueing.
    - sessions listed in `lost_sessions` fail to resume, like a deleted claude session.
    - `refuse_cancel=True` makes cancel() report "not running", like a process that has not spawned yet.

    Like the real CLI, a run announces its session (on_session) before any output, and a cancelled run's
    outcome carries no session id.
    """

    outcome: Callable[[AgentRequest], AgentOutcome] = field(
        default=lambda r: AgentOutcome(
            AgentEnd.DONE, result=f"보고: {r.prompt}", cost_usd=0.01, session_id=f"s-{r.task_id}"
        )
    )
    hold: bool = False
    lost_sessions: set[str] = field(default_factory=set)
    is_available: bool = True
    refuse_cancel: bool = False
    requests: list[AgentRequest] = field(default_factory=list)
    _gates: dict[int, asyncio.Event] = field(default_factory=dict)
    _cancelled: set[int] = field(default_factory=set)

    def available(self) -> bool:
        return self.is_available

    async def info(self) -> AgentInfo:
        return AgentInfo(bin="fake", path="/fake/claude", version="0.0.0 (fake)")

    async def run(
        self,
        request: AgentRequest,
        on_output: Callable[[AgentOutput], Awaitable[None]],
        on_session: Callable[[str], Awaitable[None]],
    ) -> AgentOutcome:
        self.requests.append(request)
        if request.resume_session in self.lost_sessions:
            return AgentOutcome(AgentEnd.RESUME_FAILED, error="No conversation found")
        await on_session(request.resume_session or f"s-{request.task_id}")
        await on_output(AgentOutput(LogKind.TOOL, "Read: README.md"))
        if self.hold:
            gate = self._gates.setdefault(request.task_id, asyncio.Event())
            await gate.wait()
            if request.task_id in self._cancelled:
                return AgentOutcome(AgentEnd.CANCELLED)
        await on_output(AgentOutput(LogKind.TEXT, f"작업 중: {request.prompt}"))
        return self.outcome(request)

    def running(self) -> list[int]:
        # read from the test thread while the app loop may add gates: copy first
        return [t for t, g in list(self._gates.items()) if not g.is_set()]

    def release(self, task_id: int) -> None:
        assert task_id in self._gates, f"task {task_id} is not held (hold=False, or not running yet?)"
        self._gates[task_id].set()

    def cancel(self, task_id: int) -> bool:
        gate: Optional[asyncio.Event] = self._gates.get(task_id)
        if self.refuse_cancel or gate is None or gate.is_set():
            return False
        self._cancelled.add(task_id)
        gate.set()
        return True

    async def shutdown(self) -> None:
        for task_id in self.running():
            self.cancel(task_id)


class FakeFetcher:
    """Stands in for the internet: `archives[url]` is what a download of that address returns."""

    def __init__(self) -> None:
        from app.skill.domain.ports import Archive

        self.archives: dict[str, Archive] = {}
        self.calls: list[str] = []
        self.gate: Optional[threading.Event] = None  # set: downloads wait until the test opens it

    async def download(self, source):  # type: ignore[no-untyped-def]
        from app.shared.domain import Invalid

        self.calls.append(source.url)
        gate, archive = self.gate, self.archives.get(source.url)  # what the server had when asked
        if gate is not None:  # a threading.Event (set from the test's thread): wait for it off the loop
            await asyncio.to_thread(gate.wait, 10)
        if archive is not None:
            return archive
        if source.url not in self.archives:
            raise Invalid("주소에 연결하지 못했어요. 인터넷 연결과 주소를 확인해 주세요.")
        return self.archives[source.url]
