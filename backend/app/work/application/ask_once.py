"""Ask the local claude one question and take its structured answer: not a task, nothing is logged or kept.

Used by ✨ AI로 채우기 (role card drafts). The run only talks: no tools, MCP servers, hooks, skills or session,
in an empty temporary folder (never an office folder).
"""

from __future__ import annotations

import asyncio
import itertools
import shutil
import tempfile

from ...shared.domain import Unavailable
from ..domain.ports import AgentEnd, AgentRequest, AgentRunner

ASK_TIMEOUT_S = 90.0
NO_CLAUDE = "claude CLI를 찾을 수 없어요. 설치와 로그인을 확인해 주세요."
TOO_SLOW = "답을 받는 데 너무 오래 걸려서 멈췄어요. 다시 눌러 주세요."
NO_ANSWER = "답을 받지 못했어요. 다시 눌러 주세요."


async def _ignore(_: object) -> None:
    return None


class AskOnce:
    def __init__(self, runner: AgentRunner, model: str, timeout_s: float = ASK_TIMEOUT_S) -> None:
        self.runner, self.model, self.timeout_s = runner, model, timeout_s
        self._ids = itertools.count(-1, -1)  # run ids below zero never meet a task's id

    async def __call__(self, system: str, prompt: str, schema: str) -> str:
        if not self.runner.available():
            raise Unavailable(NO_CLAUDE)
        workdir = tempfile.mkdtemp(prefix="auco-ask-")
        try:
            request = AgentRequest(
                task_id=next(self._ids),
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
            try:  # a timeout or a cancelled request cancels the run, which ends the claude process
                outcome = await asyncio.wait_for(self.runner.run(request, _ignore, _ignore), self.timeout_s)
            except TimeoutError:
                raise Unavailable(TOO_SLOW) from None
        finally:
            shutil.rmtree(workdir, ignore_errors=True)
        if outcome.end is not AgentEnd.DONE or not outcome.result:
            raise Unavailable(NO_ANSWER)
        return outcome.result
