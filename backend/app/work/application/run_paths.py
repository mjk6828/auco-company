"""🔀 갈림길 use cases: the app picks a done 갈림길 step's path (in the background, a talk-only claude with no tools),
or the owner picks it when the app could not. Either way the path is one the owner drew; the run then moves on as
always (the next steps run with their employee's own permissions and approvals).

Docs: docs/specs/2026-12-21-next-steps.md (C. 갈림길)
"""

from __future__ import annotations

import asyncio
import logging
from typing import Optional

from ...shared.domain import Conflict, Invalid
from ...shared.events import EventBus
from ..domain import path_choice
from ..domain.events import RunChanged
from ..domain.ports import Ask, MemberDirectory, RunRepository, TaskQueue, TaskRepository
from ..domain.usage import UsageKind, UsageTag
from ..domain.workflow import Edge
from ..domain.workflow_run import NodeState, WorkflowRun
from .workflows import CHANGED, RunView, _load_run, _Runs, run_view

log = logging.getLogger(__name__)


MAX_ASKING = 2  # 🔀 path picks asked at once
SAVE_TRIES = 5  # another node may move the run meanwhile: read it again and apply the pick again
NO_MATCH = "앱이 고를 만한 길이 없다고 했어요."
GO_ON = "다시 할 필요가 없다고 봤어요."


class PickPath(_Runs):
    """🔀 the owner picks a path of a 갈림길 step (`target` None: no path, the run goes on — only for a step with no
    forward arrow)."""

    async def __call__(self, run_id: int, node_id: str, target: Optional[str]) -> RunView:
        run = _load_run(self.runs, run_id)
        run.node(node_id)
        # an arrow it doesn't have is refused by `choose` (after it checks the step is waiting for a pick)
        edge = (run.edge(node_id, target) or Edge(node_id, target)) if target is not None else None
        version = run.version
        run.choose(node_id, edge, "owner")
        done = self._commit_and_advance(run, version)
        if done.run is None:
            raise Conflict(CHANGED)
        await self._announce(done)
        return run_view(run)


class ChoosePaths(_Runs):
    """A run changed: every 갈림길 step that is `choosing` gets one background pick per round (a step picked again
    after a ↩ is a new round). Wired to RunChanged in main.py."""

    def __init__(
        self,
        runs: RunRepository,
        tasks: TaskRepository,
        members: MemberDirectory,
        queue: TaskQueue,
        bus: EventBus,
        ask: Ask,
    ) -> None:
        super().__init__(runs, tasks, members, queue, bus)
        self.ask = ask
        self._started: set[tuple[int, str, int]] = set()  # (run, node, picks so far): one try per round
        self._asking = asyncio.Semaphore(MAX_ASKING)  # a few talk-only claude runs at once, never one per step
        self._jobs: set[asyncio.Task[None]] = set()

    async def __call__(self, event: RunChanged) -> None:
        run = event.run
        if run.id is None:
            return
        if not run.status.is_active:  # it ended: its keys are no longer needed
            self._started = {k for k in self._started if k[0] != run.id}
            return
        for node_id in run.choosing():
            key = (run.id, node_id, run.picks(node_id))
            if run.states[node_id] is not NodeState.CHOOSING or key in self._started:
                continue
            self._started.add(key)
            job = asyncio.create_task(self._go(key))
            self._jobs.add(job)
            job.add_done_callback(self._jobs.discard)

    async def _go(self, key: tuple[int, str, int]) -> None:
        run_id, node_id, _ = key
        try:
            run = self.runs.get(run_id)
            if run is None or not self._current(run, key):
                return
            paths = [e for e in run.paths(node_id) if not e.otherwise]
            lines = [path_choice.PathLine(e.when, self._name(run.node(e.target).employee_id), e.again) for e in paths]
            said = self._handover(run, node_id)
            pick = run.picked.get(node_id)  # 🙋 a step may ask for a pick and then branch
            text = path_choice.prompt(said.result, said.name, lines, pick.text if pick else None)
            async with self._asking:
                if not self._current(self.runs.get(run_id) or run, key):  # the owner picked while it waited
                    return
                tag = UsageTag(UsageKind.PATH, office_id=run.office_id, run_id=run.id, workflow_id=run.workflow_id)
                raw = await self.ask(path_choice.SYSTEM, text, path_choice.schema(len(lines)), tag=tag)
            number, reason = path_choice.read(raw, len(lines))
            picked = (paths[number - 1].source, paths[number - 1].target) if number else None
        except Exception as e:  # a timeout, no claude, a bad answer: the owner picks
            log.info("path pick for run %s node %s failed: %s", run_id, node_id, e)
            await self._safely(key, None, "", ask_owner=True)
            return
        await self._safely(key, picked, reason)

    async def _safely(
        self, key: tuple[int, str, int], picked: Optional[tuple[str, str]], reason: str, ask_owner: bool = False
    ) -> None:
        """Apply the pick; if storing it breaks, leave the pick to the owner rather than a step stuck choosing."""
        try:
            await self._apply(key, picked, reason, ask_owner)
        except Exception:
            log.exception("path pick for run %s node %s could not be applied", key[0], key[1])
            if not ask_owner:
                try:
                    await self._apply(key, None, "", ask_owner=True)
                except Exception:
                    log.exception("path pick for run %s node %s: could not hand it to the owner", key[0], key[1])

    def _current(self, run: WorkflowRun, key: tuple[int, str, int]) -> bool:
        _, node_id, round_ = key
        return run.states.get(node_id) is NodeState.CHOOSING and run.picks(node_id) == round_

    async def _apply(
        self, key: tuple[int, str, int], picked: Optional[tuple[str, str]], reason: str, ask_owner: bool = False
    ) -> None:
        run_id, node_id, _ = key
        for _ in range(SAVE_TRIES):
            run = self.runs.get(run_id)
            if run is None or not run.status.is_active or not self._current(run, key):
                return  # the owner picked meanwhile, or the run ended
            version = run.version
            if not ask_owner:
                ask_owner = not self._pick(run, node_id, picked, reason)
            if ask_owner:
                run.to_owner(node_id)
            done = self._commit_and_advance(run, version)
            if done.run is not None:
                await self._announce(done)
                return

    def _pick(self, run: WorkflowRun, node_id: str, picked: Optional[tuple[str, str]], reason: str) -> bool:
        """Apply the answer; False if it leaves the pick to the owner (0 with no 그 밖에 and a forward arrow)."""
        if picked is not None:
            edge = run.edge(*picked)
        else:
            edge = next((e for e in run.paths(node_id) if e.otherwise), None)
            if edge is None and not run.ends_here(node_id):
                return False
            reason = reason or (GO_ON if edge is None else NO_MATCH)
        try:
            run.choose(node_id, edge, "app", reason)
        except (Conflict, Invalid):  # a ↩ used up meanwhile: the owner picks
            return False
        return True

    async def idle(self) -> None:
        """Wait for the picks under way (tests, shutdown)."""
        while self._jobs:
            await asyncio.gather(*list(self._jobs), return_exceptions=True)
