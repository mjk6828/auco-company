"""🔗 이어 달리기 use cases: start a relay, move it on when a step's task ends, hand off, retry, cancel."""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from typing import Optional

from ...shared.domain import Conflict, DomainEvent, NotFound, iso
from ...shared.events import EventBus
from ..domain import meeting_brief as brief
from ..domain.events import RelayChanged, TaskChanged
from ..domain.ports import MemberDirectory, RelayRepository, TaskQueue, TaskRepository, WorkplaceDirectory
from ..domain.relay import Relay, RelayStatus, RelayStep
from ..domain.task import Task, TaskKind, TaskStatus
from .use_cases import CancelTask, TaskView, task_view

log = logging.getLogger(__name__)

MAX_LISTED = 20
CANCEL_TRIES = 30
RESTARTED = "서버가 다시 켜지면서 하던 단계가 멈췄어요."


# ---------- read models ----------


@dataclass(frozen=True)
class RelayStepView:
    employee_id: int
    prompt: str


@dataclass(frozen=True)
class RelayView:
    id: int
    office_id: int
    title: str
    steps: list[RelayStepView]
    confirm_each: bool
    status: str
    at: int
    failure: Optional[str]
    created_at: Optional[str]
    updated_at: Optional[str]


@dataclass(frozen=True)
class RelayDetail:
    relay: RelayView
    tasks: list[TaskView]  # every task the relay made, oldest first (a retried step has more than one)


def relay_view(r: Relay) -> RelayView:
    return RelayView(
        id=r.id or 0,
        office_id=r.office_id,
        title=r.title,
        steps=[RelayStepView(s.employee_id, s.prompt) for s in r.steps],
        confirm_each=r.confirm_each,
        status=r.status.value,
        at=r.at,
        failure=r.failure,
        created_at=iso(r.created_at),
        updated_at=iso(r.updated_at),
    )


@dataclass(frozen=True)
class StepIn:
    employee_id: int
    prompt: str


# ---------- shared steps ----------


@dataclass
class _Changes:
    """What one move wrote: announced together after every write (no await in between)."""

    relay: Optional[Relay] = None
    tasks: list[Task] = field(default_factory=list)


def _load(relays: RelayRepository, relay_id: int) -> Relay:
    relay = relays.get(relay_id)
    if relay is None:
        raise NotFound("이어 달리기를 찾을 수 없어요.")
    return relay


class _Relays:
    def __init__(
        self,
        relays: RelayRepository,
        tasks: TaskRepository,
        members: MemberDirectory,
        queue: TaskQueue,
        bus: EventBus,
    ) -> None:
        self.relays, self.tasks, self.members, self.queue, self.bus = relays, tasks, members, queue, bus

    def _present(self, relay: Relay) -> set[int]:
        return {m.id for m in self.members.members_of(relay.office_id)}

    def _handover(self, relay: Relay) -> Optional[brief.Handover]:
        """The previous step's latest finished task, as the current step gets it."""
        if relay.at == 0:
            return None
        done = [
            t
            for t in self.tasks.list_by_relay(relay.id)  # type: ignore[arg-type]
            if t.relay_step == relay.at - 1 and t.status is TaskStatus.DONE
        ]
        if not done:
            return brief.Handover("?", "?", "")
        last = done[-1]
        who = self.members.find(last.employee_id)
        return brief.Handover(who.name if who else "?", who.role if who else "?", last.result or "")

    def _start_step(self, relay: Relay) -> _Changes:
        """Queue the current step's task (the relay is stored and RUNNING). Its employee left → the relay stops."""
        member = self.members.find(relay.step.employee_id)
        if member is None or member.office_id != relay.office_id:
            return self._stop(relay, f"{relay.at + 1}단계 직원이 사무실에 없어요.")
        task = self.tasks.add(
            Task.assign(
                relay.office_id,
                member.id,
                brief.relay_prompt(relay, self._handover(relay)),
                TaskKind.RELAY,
                relay_id=relay.id,
                relay_step=relay.at,
            )
        )
        return _Changes(relay=relay, tasks=[task])

    def _stop(self, relay: Relay, reason: str) -> _Changes:
        status, at = relay.status, relay.at
        relay.step_failed(reason)
        return _Changes(relay=relay) if self.relays.save(relay, expect=status, at=at) else _Changes()

    async def _announce(self, done: _Changes) -> None:
        events: list[DomainEvent] = []
        if done.relay is not None:
            events.append(RelayChanged(relay=done.relay))
        events += [TaskChanged(task=t) for t in done.tasks]
        if events:
            await self.bus.publish(*events)
        for t in done.tasks:
            self.queue.submit(t.employee_id, t.id)  # type: ignore[arg-type]


# ---------- commands ----------


class StartRelay(_Relays):
    """🏃 출발: the owner's steps, the first one queued right away."""

    def __init__(
        self,
        relays: RelayRepository,
        tasks: TaskRepository,
        members: MemberDirectory,
        queue: TaskQueue,
        bus: EventBus,
        workplaces: WorkplaceDirectory,
    ) -> None:
        super().__init__(relays, tasks, members, queue, bus)
        self.workplaces = workplaces

    async def __call__(self, office_id: int, title: str, steps: list[StepIn], confirm_each: bool) -> RelayView:
        if self.workplaces.find(office_id) is None:
            raise NotFound("사무실을 찾을 수 없어요.")
        present = {m.id for m in self.members.members_of(office_id)}
        relay = Relay.start(
            office_id, title, [RelayStep.of(s.employee_id, s.prompt) for s in steps], confirm_each, present
        )
        self.relays.add(relay)
        done = self._start_step(relay)
        await self._announce(done)
        return relay_view(done.relay or relay)


class AdvanceRelay(_Relays):
    """A relay step's task changed: when it ended, the relay moves on (next step, wait for the owner, done) or
    stops (failed or cancelled)."""

    async def __call__(self, task: Task) -> None:
        if task.relay_id is None or task.is_active:
            return
        relay = self.relays.get(task.relay_id)
        if relay is None or relay.status is not RelayStatus.RUNNING or not relay.is_current(task.relay_step):
            return  # cancelled or already moved on
        tries = [t.id for t in self.tasks.list_by_relay(relay.id) if t.relay_step == task.relay_step]  # type: ignore[arg-type]
        if tries and tries[-1] != task.id:
            return  # an older try of this step
        await self._announce(self._step_ended(relay, task))

    def _step_ended(self, relay: Relay, task: Task) -> _Changes:
        where = f"{relay.at + 1}단계"
        if task.status is TaskStatus.CANCELLED:
            return self._stop(relay, f"{where} 업무가 취소됐어요.")
        if task.status is TaskStatus.FAILED:
            reason = " ".join((task.result or "").split())[:120]
            return self._stop(relay, f"{where} 업무가 실패했어요." + (f" ({reason})" if reason else ""))
        at = relay.at
        go_on = relay.step_done()
        if not self.relays.save(relay, expect=RelayStatus.RUNNING, at=at):
            return _Changes()
        if go_on:
            return self._start_step(relay)
        report = self._final_report(relay) if relay.status is RelayStatus.DONE else None  # not when WAITING
        return _Changes(relay=relay, tasks=[report] if report else [])

    def _final_report(self, relay: Relay) -> Optional[Task]:
        """The relay is done: the 👑 lead writes its final report for the 📥 보고함 (no lead → no report). Not a
        step (no relay_step): it never moves the relay."""
        writer = next((m for m in self.members.members_of(relay.office_id) if m.is_lead), None)
        if writer is None:
            return None
        done = [t for t in self.tasks.list_by_relay(relay.id) if t.status is TaskStatus.DONE]  # type: ignore[arg-type]
        steps = []
        for i, step in enumerate(relay.steps):
            last = [t for t in done if t.relay_step == i][-1:]
            who = self.members.find(last[0].employee_id) if last else None
            steps.append(brief.StepReport(who.name if who else "?", step.prompt, last[0].result or "" if last else ""))
        prompt = brief.relay_report_prompt(relay, steps)
        return self.tasks.add(Task.assign(relay.office_id, writer.id, prompt, TaskKind.REPORT, relay_id=relay.id))

    async def after_leaving(self, office_id: int, employee_id: int) -> None:
        """Someone left: their waiting relay tasks were cancelled with no event (a working employee can't leave).
        A relay that still needs them and has nothing working now stops. One whose current step is still queued
        or working (someone else's) finishes that step first: it stops when it gets to the missing employee."""
        for relay_id in [r.id for r in self.relays.list_by_status(RelayStatus.RUNNING, RelayStatus.WAITING)]:
            relay = self.relays.get(relay_id)  # type: ignore[arg-type]  # fresh: the last announce awaited
            if relay is None or not relay.status.is_active:
                continue
            if relay.office_id != office_id or employee_id not in relay.still_to_run():
                continue
            if any(t.is_active for t in self.tasks.list_by_relay(relay.id)):  # type: ignore[arg-type]
                continue
            status, at = relay.status, relay.at
            relay.member_left("단계를 맡은 직원이 사무실을 떠났어요.")
            if self.relays.save(relay, expect=status, at=at):
                await self._announce(_Changes(relay=relay))

    def after_restart(self) -> list[Task]:
        """At startup, after RecoverWork failed what was running (no browser yet: nothing to announce). A step
        that ended before the relay heard of it moves the relay on now (the cut-off one counts as failed); one
        still queued goes on by itself; no task at all → the relay stops. Returns the tasks to put in the queues."""
        started: list[Task] = []
        for relay in self.relays.list_by_status(RelayStatus.RUNNING):
            tries = [t for t in self.tasks.list_by_relay(relay.id) if relay.is_current(t.relay_step)]  # type: ignore[arg-type]
            if not tries:
                self._stop(relay, RESTARTED)
            elif not tries[-1].is_active:
                started += self._step_ended(relay, tries[-1]).tasks
        return started


class HandOffRelay(_Relays):
    """▶ 넘기기: the owner saw the step's result; the next step starts."""

    async def __call__(self, relay_id: int) -> RelayView:
        relay = _load(self.relays, relay_id)
        at = relay.at
        relay.hand_off()
        if not self.relays.save(relay, expect=RelayStatus.WAITING, at=at):
            raise Conflict("그사이 이어 달리기가 바뀌었어요. 다시 확인해 주세요.")
        done = self._start_step(relay)
        await self._announce(done)
        return relay_view(done.relay or relay)


class RetryRelayStep(_Relays):
    """🔁 이 단계부터 다시: the stopped step runs again (with the same previous result)."""

    async def __call__(self, relay_id: int) -> RelayView:
        relay = _load(self.relays, relay_id)
        relay.retry(self._present(relay))
        if not self.relays.save(relay, expect=RelayStatus.FAILED, at=relay.at):
            raise Conflict("그사이 이어 달리기가 바뀌었어요. 다시 확인해 주세요.")
        done = self._start_step(relay)
        await self._announce(done)
        return relay_view(done.relay or relay)


class CancelRelay:
    """■ 그만하기: the relay ends; its step still waiting or working is cancelled."""

    def __init__(self, relays: RelayRepository, tasks: TaskRepository, cancel: CancelTask, bus: EventBus) -> None:
        self.relays, self.tasks, self.cancel, self.bus = relays, tasks, cancel, bus

    async def __call__(self, relay_id: int) -> RelayView:
        relay = _load(self.relays, relay_id)
        status = relay.status
        relay.cancel()
        if not self.relays.save(relay, expect=status):  # cancelled first: what ends from now on moves nothing
            raise Conflict("그사이 이어 달리기가 바뀌었어요. 다시 확인해 주세요.")
        await self.bus.publish(RelayChanged(relay=relay))
        for task in self.tasks.list_by_relay(relay_id):
            if task.is_active:
                await self._stop(task.id)  # type: ignore[arg-type]
        return relay_view(relay)

    async def _stop(self, task_id: int) -> None:
        # a task whose claude is just spawning can't be stopped for a moment: try again briefly
        for _ in range(CANCEL_TRIES):
            try:
                return await self.cancel(task_id)
            except NotFound:
                return  # gone meanwhile (its office closed): nothing to stop
            except Conflict:
                await asyncio.sleep(0.1)
        log.warning("task %s kept running after its relay was cancelled", task_id)


class ListRelays:
    def __init__(self, relays: RelayRepository) -> None:
        self.relays = relays

    def __call__(self, office_id: int) -> list[RelayView]:
        return [relay_view(r) for r in self.relays.list_by_office(office_id, MAX_LISTED)]


class GetRelay:
    def __init__(self, relays: RelayRepository, tasks: TaskRepository) -> None:
        self.relays, self.tasks = relays, tasks

    def __call__(self, relay_id: int) -> RelayDetail:
        relay = _load(self.relays, relay_id)
        return RelayDetail(relay_view(relay), [task_view(t) for t in self.tasks.list_by_relay(relay_id)])


class ClearOfficeRelays:
    """The office closed: its relays and their work go."""

    def __init__(self, relays: RelayRepository, tasks: TaskRepository) -> None:
        self.relays, self.tasks = relays, tasks

    def __call__(self, office_id: int) -> None:
        self.relays.delete_by_office(office_id)
        self.tasks.delete_relay_work(office_id)
