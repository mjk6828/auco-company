"""⏰ 예약 use cases: a workflow's weekday-and-time schedules, and firing the ones whose time has come."""

from __future__ import annotations

import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime, tzinfo
from typing import Optional

from ...shared.domain import Conflict, DomainError, Invalid, NotFound, iso
from ...shared.events import EventBus
from ..domain.events import RunChanged, ScheduleRemoved, ScheduleSaved
from ..domain.ports import RunRepository, ScheduleRepository, WorkflowRepository
from ..domain.schedule import BUSY, MAX_SCHEDULES, Schedule
from ..domain.workflow import Workflow
from ..domain.workflow_run import WorkflowRun
from .workflows import StartRun

log = logging.getLogger(__name__)

CHANGED = "그사이 예약이 바뀌었어요. 다시 확인해 주세요."


@dataclass(frozen=True)
class ScheduleView:
    id: int
    office_id: int
    workflow_id: int
    days: list[int]  # 0 = Monday
    at: str  # "HH:MM", this computer's local time
    label: str  # "평일 09:00"
    inputs: dict[str, str]
    enabled: bool
    next_at: Optional[str]
    last_at: Optional[str]
    last_run_id: Optional[int]
    last_note: Optional[str]
    version: int


def schedule_view(s: Schedule) -> ScheduleView:
    return ScheduleView(
        id=s.id or 0,
        office_id=s.office_id,
        workflow_id=s.workflow_id,
        days=sorted(s.days),
        at=s.at,
        label=s.label,
        inputs=dict(s.inputs),
        enabled=s.enabled,
        next_at=iso(s.next_at),
        last_at=iso(s.last_at),
        last_run_id=s.last_run_id,
        last_note=s.last_note,
        version=s.version,
    )


def _workflow(workflows: WorkflowRepository, workflow_id: int) -> Workflow:
    wf = workflows.get(workflow_id)
    if wf is None:
        raise NotFound("워크플로우를 찾을 수 없어요.")
    return wf


def _schedule(schedules: ScheduleRepository, schedule_id: int) -> Schedule:
    s = schedules.get(schedule_id)
    if s is None:
        raise NotFound("예약을 찾을 수 없어요.")
    return s


@dataclass(frozen=True)
class ScheduleIn:
    days: list[int]
    at: str
    inputs: Mapping[str, str]
    enabled: bool


class _Schedules:
    def __init__(
        self,
        schedules: ScheduleRepository,
        workflows: WorkflowRepository,
        bus: EventBus,
        clock: Callable[[], datetime],
        tz: Optional[tzinfo] = None,
    ) -> None:
        self.schedules, self.workflows, self.bus, self.clock, self.tz = schedules, workflows, bus, clock, tz


class CreateSchedule(_Schedules):
    async def __call__(self, workflow_id: int, body: ScheduleIn) -> ScheduleView:
        wf = _workflow(self.workflows, workflow_id)
        if len(self.schedules.list_by_workflow(workflow_id)) >= MAX_SCHEDULES:
            raise Invalid(f"예약은 워크플로우마다 {MAX_SCHEDULES}개까지 둘 수 있어요.")
        s = Schedule.create(
            wf.office_id, workflow_id, body.days, body.at, body.inputs, wf.blanks(), body.enabled, self.clock(), self.tz
        )
        s = self.schedules.add(s)
        await self.bus.publish(ScheduleSaved(schedule=s))
        return schedule_view(s)


class UpdateSchedule(_Schedules):
    """Change it as the owner saw it (`version`): days, time, values, on or off. The next time is planned anew."""

    async def __call__(self, schedule_id: int, version: int, body: ScheduleIn) -> ScheduleView:
        s = _schedule(self.schedules, schedule_id)
        if s.version != version:
            raise Conflict(CHANGED)
        wf = _workflow(self.workflows, s.workflow_id)
        s.change(body.days, body.at, body.inputs, wf.blanks(), body.enabled, self.clock(), self.tz)
        if not self.schedules.save(s, expect=version):
            raise Conflict(CHANGED)
        await self.bus.publish(ScheduleSaved(schedule=s))
        return schedule_view(s)


class DeleteSchedule:
    def __init__(self, schedules: ScheduleRepository, bus: EventBus) -> None:
        self.schedules, self.bus = schedules, bus

    async def __call__(self, schedule_id: int) -> None:
        s = _schedule(self.schedules, schedule_id)
        self.schedules.delete(schedule_id)
        await self.bus.publish(
            ScheduleRemoved(office_id=s.office_id, workflow_id=s.workflow_id, schedule_id=schedule_id)
        )


class ListSchedules:
    def __init__(self, schedules: ScheduleRepository) -> None:
        self.schedules = schedules

    def of_workflow(self, workflow_id: int) -> list[ScheduleView]:
        return [schedule_view(s) for s in self.schedules.list_by_workflow(workflow_id)]

    def of_office(self, office_id: int) -> list[ScheduleView]:
        return [schedule_view(s) for s in self.schedules.list_by_office(office_id)]


class FireSchedules:
    """One tick (every 30 s in the app): every turned-on schedule whose time has come moves on to its next time
    first (stored on condition: it can't fire twice), then runs its workflow, or says why not: missed (found too
    late: the app was off), the last run isn't finished, or the picture can't run."""

    def __init__(
        self,
        schedules: ScheduleRepository,
        runs: RunRepository,
        start: StartRun,
        bus: EventBus,
        tz: Optional[tzinfo] = None,
    ) -> None:
        self.schedules, self.runs, self.start, self.bus, self.tz = schedules, runs, start, bus, tz

    async def tick(self, now: datetime) -> None:
        for s in self.schedules.list_due(now):
            try:
                await self._fire(s, now)
            except Exception:  # one schedule's trouble never stops the others (nor the ticker)
                log.exception("schedule %s failed to fire", s.id)

    async def _fire(self, s: Schedule, now: datetime) -> None:
        version = s.version
        _, missed = s.came_round(now, self.tz)
        if not self.schedules.save(s, expect=version):
            return  # changed or deleted meanwhile, or another tick has it
        if missed or await self._run(s):
            await self.bus.publish(ScheduleSaved(schedule=s))
            return
        # the note lost a race while the run started (the owner changed or deleted it): say what is stored now
        stored = self.schedules.get(s.id)  # type: ignore[arg-type]
        if stored is not None:
            await self.bus.publish(ScheduleSaved(schedule=stored))

    async def _give_up(self, unpicked: list[WorkflowRun]) -> None:
        """🙋 the new run started: this schedule's earlier one that nobody picked for ends here."""
        for r in unpicked:
            version = r.version
            r.give_up()
            if self.runs.save(r, expect=version):  # else the owner picked (or stopped it) this very moment
                await self.bus.publish(RunChanged(run=r))

    async def _run(self, s: Schedule) -> bool:
        """Start its workflow (or note why not). False when the note couldn't be stored."""
        version = s.version
        old = self.runs.list_unfinished(s.workflow_id)
        unpicked = [r for r in old if r.schedule_id == s.id and r.only_waits_for_a_pick()]
        if self.runs.count_unfinished(s.workflow_id) > len(unpicked):  # also one that can't be read
            s.skipped(BUSY)
        else:
            try:
                run = await self.start(s.workflow_id, s.inputs, schedule_id=s.id)
                s.ran(run.id)
                await self._give_up(unpicked)
            except DomainError as e:  # can't run now: nobody on a node, a blank without a value, …
                s.skipped(e.message)
        return self.schedules.save(s, expect=version)  # a lost race only loses the note
