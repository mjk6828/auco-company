"""Ask the local claude one question and take its structured answer: not a task, nothing of it is logged or kept
but its 💰 usage (numbers only).

Used by ✨ AI로 채우기 (role card, recipe and kit drafts, 💬 고치기) and 🔀 길 고르기. The run only talks: no tools,
MCP servers, hooks, skills or session, in an empty temporary folder (never an office folder).
"""

from __future__ import annotations

import asyncio
import itertools
import shutil
import tempfile
from collections.abc import Callable
from typing import Optional

from ...shared.domain import Unavailable
from ..domain.ports import AgentEnd, AgentOutcome, AgentRequest, AgentRunner
from ..domain.usage import UsageKind, UsageTag

ASK_TIMEOUT_S = 90.0
STOP_WAIT_S = 10.0  # after a timeout: how long to wait for the stopped claude's last numbers
NO_CLAUDE = "claude CLI를 찾을 수 없어요. 설치와 로그인을 확인해 주세요."
TOO_SLOW = "답을 받는 데 너무 오래 걸려서 멈췄어요. 다시 눌러 주세요."
NO_ANSWER = "답을 받지 못했어요. 다시 눌러 주세요."

RecordUsage = Callable[[UsageTag, AgentOutcome], None]


async def _ignore(_: object) -> None:
    return None


# run ids below zero never meet a task's id; one count for every AskOnce, because they share a runner that knows a run
# (to stop it) by its id
_ids = itertools.count(-1, -1)


class AskOnce:
    """`kind`: what its usage counts as when the caller gives no tag (✨ drafts by default)."""

    def __init__(
        self,
        runner: AgentRunner,
        model: str,
        timeout_s: float = ASK_TIMEOUT_S,
        kind: UsageKind = UsageKind.DRAFT,
        record_usage: Optional[RecordUsage] = None,
    ) -> None:
        self.runner, self.model, self.timeout_s = runner, model, timeout_s
        self.kind, self.record_usage = kind, record_usage

    async def __call__(self, system: str, prompt: str, schema: str, tag: Optional[UsageTag] = None) -> str:
        if not self.runner.available():
            raise Unavailable(NO_CLAUDE)
        workdir = tempfile.mkdtemp(prefix="auco-ask-")
        request = AgentRequest(
            task_id=next(_ids),
            prompt=prompt,
            workdir=workdir,
            model=self.model,
            permission_mode="default",
            system_prompt=system,
            resume_session=None,
            persist_session=False,
            talk_only=True,
            json_schema=schema,
        )
        job = asyncio.ensure_future(self.runner.run(request, _ignore, _ignore))
        timed_out = True
        try:
            await asyncio.wait({job}, timeout=self.timeout_s)
            timed_out = not job.done()
        finally:
            # too slow, or the request itself was cancelled (the browser left): stop claude and wait a little for
            # its outcome, so what it used so far still counts
            try:
                if not job.done():
                    await self._stop(job, request.task_id)
                self._count(tag, job)
            finally:  # even if cancelled again while waiting: never leave the run going or the folder behind
                if not job.done():
                    job.cancel()
                shutil.rmtree(workdir, ignore_errors=True)
        if timed_out:
            raise Unavailable(TOO_SLOW)
        outcome = job.result()
        if outcome.end is not AgentEnd.DONE or not outcome.result:
            raise Unavailable(NO_ANSWER)
        return outcome.result

    async def _stop(self, job: asyncio.Future[AgentOutcome], run_id: int) -> None:
        if self.runner.cancel(run_id):
            await asyncio.shield(asyncio.wait({job}, timeout=STOP_WAIT_S))
        if not job.done():  # not spawned yet, or it did not stop: end the run itself
            job.cancel()
            await asyncio.shield(asyncio.wait({job}))

    def _count(self, tag: Optional[UsageTag], job: asyncio.Future[AgentOutcome]) -> None:
        if self.record_usage is None or not job.done() or job.cancelled() or job.exception() is not None:
            return
        self.record_usage(tag or UsageTag(kind=self.kind), job.result())
