"""Test doubles. Nothing here ever starts the real claude CLI."""

from __future__ import annotations

import asyncio
import threading
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Optional

from app.shared.domain import Unavailable
from app.work.domain.github import TrackerIssue
from app.work.domain.ports import (
    AgentEnd,
    AgentInfo,
    AgentOutcome,
    AgentOutput,
    AgentRequest,
    TrackerStatus,
)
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


@dataclass
class FakeTracker:
    """🐙 GitHub for tests: `repo` is every folder's origin (None = not a GitHub folder), `issues` what it has.
    `down` makes every call fail like a gh that can't answer; `calls` records what was asked."""

    repo: Optional[str] = "o/r"
    issues: dict[int, TrackerIssue] = field(default_factory=dict)
    status_ok: bool = True
    down: Optional[str] = None
    repo_down: bool = False  # `down` applies to finding the repository too (no git)
    fail_on: dict[int, str] = field(default_factory=dict)  # issue number → Unavailable message on `get`
    calls: list[tuple] = field(default_factory=list)

    def put(self, number: int, title: str = "제목", body: str = "본문", state: str = "open") -> None:
        self.issues[number] = TrackerIssue(number, title, body, state, ("bug",), "kim", "2026-12-18T10:00:00Z")

    posted: list[tuple[str, int, str]] = field(default_factory=list)  # (repo, number, body) comments
    closed: list[tuple[str, int]] = field(default_factory=list)

    def _check(self) -> None:
        if self.down:
            raise Unavailable(self.down)

    async def repo_of(self, workdir: str) -> Optional[str]:
        self.calls.append(("repo_of", workdir))
        if self.repo_down:
            self._check()
        return self.repo

    async def status(self) -> TrackerStatus:
        return TrackerStatus(True) if self.status_ok else TrackerStatus(False, "로그인 안 됨")

    async def list_open(self, repo: str, search: str, limit: int) -> list[TrackerIssue]:
        self.calls.append(("list", repo, search, limit))
        self._check()
        return [i for i in self.issues.values() if i.state == "open"][:limit]

    async def get(self, repo: str, number: int) -> Optional[TrackerIssue]:
        self.calls.append(("get", repo, number))
        self._check()
        if number in self.fail_on:
            raise Unavailable(self.fail_on[number])
        return self.issues.get(number)

    async def comment(self, repo: str, number: int, body: str) -> Optional[str]:
        self.calls.append(("comment", repo, number))
        self._check()
        self.posted.append((repo, number, body))
        return f"https://github.com/{repo}/issues/{number}#issuecomment-{len(self.posted)}"

    async def close(self, repo: str, number: int) -> None:
        self.calls.append(("close", repo, number))
        self._check()
        self.closed.append((repo, number))

    # 📤 pull requests: `branches` exist in every folder; `pr_fail` / `pr_unsure` make opening one fail
    branches: set[str] = field(default_factory=set)
    pulls: list[tuple[str, str, str, str, str]] = field(default_factory=list)  # (workdir, repo, branch, title, body)
    pr_fail: Optional[str] = None
    pr_unsure: bool = False

    async def has_branch(self, workdir: str, branch: str) -> bool:
        return branch in self.branches

    async def default_branch(self, repo: str) -> str:
        return "main"

    async def open_pull_request(self, workdir: str, repo: str, branch: str, title: str, body: str) -> str:
        self.calls.append(("pull_request", repo, branch))
        if self.pr_unsure:
            from app.work.domain.publication import PublishUnsure

            raise PublishUnsure("GitHub이 제때 답하지 않았어요.")
        if self.pr_fail:
            raise Unavailable(self.pr_fail)
        self.pulls.append((workdir, repo, branch, title, body))
        return f"https://github.com/{repo}/pull/{len(self.pulls)}"
