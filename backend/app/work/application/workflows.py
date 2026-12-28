"""🧩 워크플로우 use cases: save the picture, run it, move a run on when a node's task ends, hand off, retry, cancel."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any, Optional

from ...shared.domain import Conflict, DomainEvent, Invalid, NotFound, iso
from ...shared.events import EventBus
from ..domain import meeting_brief as brief
from ..domain.candidates import candidates
from ..domain.events import RunChanged, TaskChanged, WorkflowRemoved, WorkflowSaved
from ..domain.found_pages import FoundPages, run_key
from ..domain.ports import (
    MemberDirectory,
    ResultEditRepository,
    RunRepository,
    ScheduleRepository,
    TaskQueue,
    TaskRepository,
    WorkflowRepository,
    WorkplaceDirectory,
)
from ..domain.result_title import matches, result_title
from ..domain.task import Task, TaskKind, TaskStatus
from ..domain.workflow import KEEP, Edge, FieldHint, Node, PublishTarget, Workflow
from ..domain.workflow_run import PICK_ONE, NodeState, Pick, Rating, RunStatus, WorkflowRun
from .result_edits import EditedView, edited_view
from .use_cases import CancelTask, TaskView, task_view

log = logging.getLogger(__name__)

MAX_LISTED = 20
RESULTS_SHOWN = 20  # 🎁 per page
RESULTS_READ = 50  # 🎁 runs read at a time while looking for them
CANCEL_TRIES = 30
RESTARTED = "서버가 다시 켜지면서 하던 노드가 멈췄어요."
LEFT = "노드를 맡은 직원이 사무실을 떠났어요."
MISSING = "노드를 맡은 직원이 사무실에 없어요."
BUSY = "이 레시피가 지금 일하고 있어요. 끝난 뒤에 골라 주세요."
BUSY_AGAIN = "이 실행에서 다른 후보로 이어 한 실행이 일하고 있어요. 끝난 뒤에 다시 해 주세요."
CHANGED = "그사이 워크플로우가 바뀌었어요. 다시 확인해 주세요."


# ---------- read models ----------


@dataclass(frozen=True)
class NodeView:
    id: str
    employee_id: Optional[int]
    prompt: str
    confirm: bool
    x: int
    y: int
    grants: list[str] = field(default_factory=list)  # 🔑 단계 허락 (bundle keys and remembered rules)
    choose: bool = False  # 🙋 the owner picks one thing from the result
    auto_pick: bool = False  # ⭐ the app takes the first candidate instead


@dataclass(frozen=True)
class EdgeView:
    source: str
    target: str
    when: str = ""  # 🔀 the condition (owner's words)
    otherwise: bool = False  # 🔀 그 밖에
    again: bool = False  # ↩ 다시 (back to an earlier step)


@dataclass(frozen=True)
class ChoosingView:
    """🔀 a 갈림길 node waiting for its path: the app is picking ("app") or the owner must ("owner")."""

    node: str
    by: str
    paths: list[EdgeView]
    can_go_on: bool  # no forward arrow: "none of these" (target null) is a pick too


@dataclass(frozen=True)
class WorkflowView:
    id: int
    office_id: int
    title: str
    nodes: list[NodeView]
    edges: list[EdgeView]
    blanks: list[str]
    version: int
    created_at: Optional[str]
    updated_at: Optional[str]
    about: str = ""
    fields: dict[str, dict[str, Any]] = field(default_factory=dict)  # blank → {"hint", "example", "long"}
    deliverable: Optional[str] = None
    result_node: Optional[str] = None  # the node whose result is the 결과물 (the chosen one or the last)
    publish_stage: str = "ready"
    publish_to: Optional[dict[str, str]] = None  # 📤 {"kind", "branch_blank"}
    auto_off_reason: str = ""  # 📤 why 🤖 was turned off by the app
    auto_since: Optional[str] = None  # 📤 🤖 on since (runs started after it go up by themselves)
    result_format: str = "plain"  # 🎁 plain / blog / youtube


@dataclass(frozen=True)
class PickView:
    name: str
    own: bool  # the owner's own words (else agent output: text only)
    by_app: bool = False  # ⭐ the app took the first candidate


@dataclass(frozen=True)
class OfferView:
    name: str  # agent output: text only
    why: str
    picked: bool = False  # 🙋 already picked from this research


@dataclass(frozen=True)
class ToPickView:
    node: str
    task_id: int
    offers: list[OfferView]  # none: only 직접 적기


@dataclass(frozen=True)
class RunView:
    id: int
    office_id: int
    workflow_id: Optional[int]
    title: str
    nodes: list[NodeView]
    edges: list[EdgeView]
    inputs: dict[str, str]
    states: dict[str, str]
    status: str
    failure: Optional[str]
    schedule_id: Optional[int]  # ⏰ started by a schedule
    version: int
    created_at: Optional[str]
    updated_at: Optional[str]
    deliverable: Optional[str] = None  # 📋 the node whose result is the 결과물
    rating: Optional[str] = None  # used / edited / unused
    rounds: dict[str, int] = field(default_factory=dict)  # ↩ "source>target" → times taken
    choices: list[dict[str, Any]] = field(default_factory=list)  # 🔀 every pick, oldest first
    choosing: list[ChoosingView] = field(default_factory=list)  # 🔀 nodes waiting for a path
    picks: dict[str, PickView] = field(default_factory=dict)  # 🙋 step → what the owner picked
    again_of: Optional[int] = None  # 🙋 the run whose earlier steps' results it took over


@dataclass(frozen=True)
class RunDetail:
    run: RunView
    tasks: list[TaskView]  # every task the run made, oldest first (a retried node has more than one)
    to_pick: list[ToPickView] = field(default_factory=list)  # 🙋 steps waiting for the owner's pick
    pick_again: list[ToPickView] = field(default_factory=list)  # 🙋 다른 후보로 또 하기, once it is over
    edited: Optional[EditedView] = None  # ✏️ the owner's version of the 결과물


def _node_views(nodes: tuple[Node, ...]) -> list[NodeView]:
    return [
        NodeView(n.id, n.employee_id, n.prompt, n.confirm, n.x, n.y, list(n.grants), n.choose, n.auto_pick)
        for n in nodes
    ]


def _edge_views(edges: Iterable[Edge]) -> list[EdgeView]:
    return [EdgeView(e.source, e.target, e.when, e.otherwise, e.again) for e in edges]


def workflow_view(w: Workflow) -> WorkflowView:
    try:
        blanks = w.blanks()
    except Invalid:  # stored by an older rule: show it, running will say what's wrong
        blanks = []
    return WorkflowView(
        id=w.id or 0,
        office_id=w.office_id,
        title=w.title,
        nodes=_node_views(w.nodes),
        edges=_edge_views(w.edges),
        blanks=blanks,
        version=w.version,
        created_at=iso(w.created_at),
        updated_at=iso(w.updated_at),
        about=w.about,
        fields={k: {"hint": v.hint, "example": v.example, "long": v.long} for k, v in w.fields.items()},
        deliverable=w.deliverable,
        result_node=w.result_node() if w.nodes else None,
        publish_stage=w.publish_stage,
        publish_to={"kind": w.publish_to.kind, "branch_blank": w.publish_to.branch_blank} if w.publish_to else None,
        auto_off_reason=w.auto_off_reason,
        auto_since=iso(w.auto_since) if w.auto_since else None,
        result_format=w.result_format,
    )


def run_view(r: WorkflowRun) -> RunView:
    return RunView(
        id=r.id or 0,
        office_id=r.office_id,
        workflow_id=r.workflow_id,
        title=r.title,
        nodes=_node_views(r.nodes),
        edges=_edge_views(r.edges),
        inputs=dict(r.inputs),
        states={k: v.value for k, v in r.states.items()},
        status=r.status.value,
        failure=r.failure,
        schedule_id=r.schedule_id,
        version=r.version,
        created_at=iso(r.created_at),
        updated_at=iso(r.updated_at),
        deliverable=r.result_node(),  # 🔀 never a step that was not taken
        rating=r.rating.value if r.rating else None,
        rounds=dict(r.rounds),
        choices=[dict(c) for c in r.choices],
        choosing=[
            ChoosingView(
                i,
                "app" if r.states[i] is NodeState.CHOOSING else "owner",
                _edge_views(r.paths(i)),
                r.ends_here(i),
            )
            for i in r.choosing()
        ],
        picks={k: PickView(p.name, p.own, p.by_app) for k, p in r.picked.items()},
        again_of=r.again_of,
    )


def _last_done(tasks: list[Task], node_id: str) -> Optional[Task]:
    return next((t for t in reversed(tasks) if t.node_id == node_id and t.status is TaskStatus.DONE), None)


def _offers(task: Task, picked: Iterable[str] = ()) -> list[OfferView]:
    """`picked`: the whole text of what was already picked from it."""
    gone = set(picked)
    return [OfferView(c.name, c.why, c.text in gone) for c in candidates(task.result or "")]


def _working(runs: Iterable[WorkflowRun]) -> bool:
    return any(r.status.is_active and not r.only_waits_for_a_pick() for r in runs)


def _same_research(runs: RunRepository, run: WorkflowRun) -> list[WorkflowRun]:
    """The run that did the research, and every one that went on from it."""
    first = run.again_of or run.id or 0
    source = runs.get(first)
    return ([source] if source else []) + runs.list_again(first)


@dataclass(frozen=True)
class ChoiceIn:
    """🙋 the owner's pick: a candidate's number (1-based) in the report of `task_id`, or their own line."""

    number: Optional[int] = None
    task_id: Optional[int] = None
    text: str = ""


@dataclass(frozen=True)
class NodeIn:
    id: str
    employee_id: Optional[int]
    prompt: str
    confirm: bool = False
    x: int = 0
    y: int = 0
    grants: Optional[tuple[str, ...]] = None  # 🔑 None: a saved step keeps its own (a new one has none)
    choose: Optional[bool] = None  # 🙋 None: as saved
    auto_pick: Optional[bool] = None  # ⭐ None: as saved


@dataclass(frozen=True)
class EdgeIn:
    source: str
    target: str
    when: str = ""
    otherwise: bool = False
    again: bool = False


@dataclass(frozen=True)
class LookIn:
    """📋 how a recipe shows itself. None leaves that part as it is (an older editor doesn't send it)."""

    about: Optional[str] = None
    # blank → (hint, example) or (hint, example, 📄 long; None: as saved)
    fields: Optional[Mapping[str, tuple[str, str] | tuple[str, str, Optional[bool]]]] = None
    deliverable: Optional[str] = ""  # "": unchanged, None: the last node
    publish_stage: Optional[str] = None
    publish_to: Any = KEEP  # 📤 (kind, branch blank), None: no target, KEEP: unchanged
    result_format: Optional[str] = None  # 🎁 plain / blog / youtube, None: unchanged


def _guide(saved: Optional[FieldHint], hint: str, example: str, long: Optional[bool] = None) -> FieldHint:
    """A guide as sent; one sent without 📄 long (an older editor) keeps what is saved."""
    return FieldHint.of(hint, example, bool(saved and saved.long) if long is None else long)


def _present(wf: Workflow, look: Optional[LookIn]) -> None:
    if look is None:
        return
    fields = None if look.fields is None else {k: _guide(wf.fields.get(k), *v) for k, v in look.fields.items()}
    target = look.publish_to
    if target is not KEEP and target is not None:
        target = PublishTarget.of(*target)
    wf.present(look.about, fields, look.deliverable, look.publish_stage, target, look.result_format)


def _picture(
    nodes: list[NodeIn], edges: list[EdgeIn], members: set[int], saved: Iterable[Node] = ()
) -> tuple[list[Node], list[Edge]]:
    """The nodes and arrows as sent. 🔑 a step sent without `grants` keeps what the saved step (`saved`, same id)
    has; the domain then drops them if its employee changed."""
    if any(n.employee_id is not None and n.employee_id not in members for n in nodes):
        raise Invalid("이 사무실에 없는 직원이 노드에 있어요.")
    saved = list(saved)
    kept = {n.id: n.grants for n in saved}
    grants = lambda n: kept.get(n.id, ()) if n.grants is None else n.grants  # noqa: E731
    chose = {n.id for n in saved if n.choose}
    choose = lambda n: (n.id in chose and n.confirm) if n.choose is None else n.choose  # noqa: E731
    auto = {n.id for n in saved if n.auto_pick}
    auto_pick = lambda n: n.id in auto if n.auto_pick is None else n.auto_pick  # noqa: E731
    return (
        [
            Node.of(n.id, n.employee_id, n.prompt, n.confirm, n.x, n.y, grants(n), choose(n), auto_pick(n))
            for n in nodes
        ],
        [Edge.of(e.source, e.target, e.when, e.otherwise, e.again) for e in edges],
    )


def _load_workflow(workflows: WorkflowRepository, workflow_id: int) -> Workflow:
    wf = workflows.get(workflow_id)
    if wf is None:
        raise NotFound("워크플로우를 찾을 수 없어요.")
    return wf


def _load_run(runs: RunRepository, run_id: int) -> WorkflowRun:
    run = runs.get(run_id)
    if run is None:
        raise NotFound("워크플로우 실행 기록을 찾을 수 없어요.")
    return run


# ---------- saved workflows ----------


class _Workflows:
    def __init__(self, workflows: WorkflowRepository, members: MemberDirectory, bus: EventBus) -> None:
        self.workflows, self.members, self.bus = workflows, members, bus

    def _present(self, office_id: int) -> set[int]:
        return {m.id for m in self.members.members_of(office_id)}


class CreateWorkflow(_Workflows):
    def __init__(
        self, workflows: WorkflowRepository, members: MemberDirectory, bus: EventBus, workplaces: WorkplaceDirectory
    ) -> None:
        super().__init__(workflows, members, bus)
        self.workplaces = workplaces

    async def __call__(
        self, office_id: int, title: str, nodes: list[NodeIn], edges: list[EdgeIn], look: Optional[LookIn] = None
    ) -> WorkflowView:
        if self.workplaces.find(office_id) is None:
            raise NotFound("사무실을 찾을 수 없어요.")
        picture = _picture(nodes, edges, self._present(office_id))
        made = Workflow.create(office_id, title, *picture)
        _present(made, look)
        wf = self.workflows.add(made)
        await self.bus.publish(WorkflowSaved(workflow=wf))
        return workflow_view(wf)


class UpdateWorkflow(_Workflows):
    """💾 저장 over an existing one: refused (409) if it changed since the owner opened it (`version`)."""

    async def __call__(  # noqa: PLR0913
        self,
        workflow_id: int,
        version: int,
        title: str,
        nodes: list[NodeIn],
        edges: list[EdgeIn],
        look: Optional[LookIn] = None,
    ) -> WorkflowView:
        wf = _load_workflow(self.workflows, workflow_id)
        if wf.version != version:
            raise Conflict(CHANGED)
        wf.edit(title, *_picture(nodes, edges, self._present(wf.office_id), wf.nodes))
        _present(wf, look)
        if not self.workflows.save(wf, expect=version):
            raise Conflict(CHANGED)
        await self.bus.publish(WorkflowSaved(workflow=wf))
        return workflow_view(wf)


class DeleteWorkflow:
    """🗑️: the picture and its ⏰ schedules go; its runs stay as records (they keep their own copy)."""

    def __init__(
        self, workflows: WorkflowRepository, runs: RunRepository, schedules: ScheduleRepository, bus: EventBus
    ) -> None:
        self.workflows, self.runs, self.schedules, self.bus = workflows, runs, schedules, bus

    async def __call__(self, workflow_id: int) -> None:
        wf = _load_workflow(self.workflows, workflow_id)
        self.workflows.delete(workflow_id)
        self.schedules.delete_by_workflow(workflow_id)  # the screen drops them with the workflow
        self.runs.forget_workflow(workflow_id)
        await self.bus.publish(WorkflowRemoved(office_id=wf.office_id, workflow_id=workflow_id))


class ForgetLeaver:
    """Someone left: their nodes in saved workflows wait for someone else (shown as "직원 없음")."""

    def __init__(self, workflows: WorkflowRepository, bus: EventBus) -> None:
        self.workflows, self.bus = workflows, bus

    async def __call__(self, office_id: int, employee_id: int) -> None:
        changed = []
        for wf in self.workflows.list_by_office(office_id):
            version = wf.version
            if wf.forget(employee_id) and self.workflows.save(wf, expect=version):
                changed.append(wf)
        if changed:
            await self.bus.publish(*[WorkflowSaved(workflow=wf) for wf in changed])


class ListWorkflows:
    def __init__(self, workflows: WorkflowRepository) -> None:
        self.workflows = workflows

    def __call__(self, office_id: int) -> list[WorkflowView]:
        return [workflow_view(w) for w in self.workflows.list_by_office(office_id)]


class GetWorkflow:
    def __init__(self, workflows: WorkflowRepository) -> None:
        self.workflows = workflows

    def __call__(self, workflow_id: int) -> WorkflowView:
        return workflow_view(_load_workflow(self.workflows, workflow_id))


# ---------- runs: shared steps ----------


@dataclass
class _Changes:
    """What one move wrote: announced together after every write (no await in between)."""

    run: Optional[WorkflowRun] = None
    tasks: list[Task] = field(default_factory=list)


class _Runs:
    def __init__(
        self,
        runs: RunRepository,
        tasks: TaskRepository,
        members: MemberDirectory,
        queue: TaskQueue,
        bus: EventBus,
    ) -> None:
        self.runs, self.tasks, self.members, self.queue, self.bus = runs, tasks, members, queue, bus

    def _present(self, run: WorkflowRun) -> set[int]:
        return {m.id for m in self.members.members_of(run.office_id)}

    def _here(self, run: WorkflowRun, employee_id: int) -> bool:
        m = self.members.find(employee_id)
        return m is not None and m.office_id == run.office_id

    def _name(self, employee_id: Optional[int]) -> str:
        who = self.members.find(employee_id) if employee_id is not None else None
        return who.name if who else "직원"

    def _handover(self, run: WorkflowRun, node_id: str, tasks: Optional[list[Task]] = None) -> brief.Handover:
        """What a node reported: its latest finished task."""
        tasks = tasks if tasks is not None else self.tasks.list_by_run(run.id)  # type: ignore[arg-type]
        done = [t for t in tasks if t.node_id == node_id and t.status is TaskStatus.DONE]
        employee = run.node(node_id).employee_id
        who = self.members.find(employee) if employee is not None else None
        last = (done[-1].result or "") if done else ""
        return brief.Handover(who.name if who else "?", who.role if who else "?", last)

    def _handovers(self, run: WorkflowRun, node_id: str) -> list[brief.Handover]:
        """What every node before this one reported: its latest finished task."""
        tasks = self.tasks.list_by_run(run.id)  # type: ignore[arg-type]
        # 🔀 a step that was not taken (안 감) handed nothing over
        return [self._handover(run, p, tasks) for p in run.parents(node_id) if run.states[p] is not NodeState.PASSED]

    def _prompt(self, run: WorkflowRun, node_id: str) -> str:
        """↩ a step sent back by a 갈림길 step also gets that step's latest result as feedback."""
        back = run.feedback_from(node_id)
        feedback = self._handover(run, back) if back is not None else None
        return brief.workflow_prompt(run, node_id, self._handovers(run, node_id), feedback)

    def _advance(self, run: WorkflowRun) -> _Changes:
        """Start every node that can start now (the run is stored). If one of them belongs to someone who is no
        longer here, start none: their nodes fail, and the run stops once what works now has finished."""
        ready = run.ready()
        if not ready:
            return _Changes()
        version = run.version
        missing = {e for e in (run.node(i).employee_id or 0 for i in ready) if not self._here(run, e)}
        if missing:
            for e in missing:
                run.member_left(e, MISSING)
            return _Changes(run=run) if self.runs.save(run, expect=version) else _Changes()
        for i in ready:
            run.begin(i)
        if not self.runs.save(run, expect=version):  # stored first: a crash now looks like "no task" on restart
            return _Changes()
        tasks = [
            self.tasks.add(
                Task.assign(
                    run.office_id,
                    run.node(i).employee_id,  # type: ignore[arg-type]
                    self._prompt(run, i),
                    TaskKind.WORKFLOW,
                    run_id=run.id,
                    node_id=i,
                )
            )
            for i in ready
        ]
        return _Changes(run=run, tasks=tasks)

    def _ended(self, run: WorkflowRun, node_id: str, task: Task) -> None:
        """Apply a node task's end to the run (not stored yet)."""
        who = self._name(run.node(node_id).employee_id)
        if task.status is TaskStatus.CANCELLED:
            run.node_failed(node_id, f"{who}의 업무가 취소됐어요.")
        elif task.status is TaskStatus.FAILED:
            reason = " ".join((task.result or "").split())[:120]
            run.node_failed(node_id, f"{who}의 업무가 실패했어요." + (f" ({reason})" if reason else ""))
        else:
            run.node_done(node_id)
            self._pick_first(run, node_id, task)

    def _pick_first(self, run: WorkflowRun, node_id: str, task: Task) -> None:
        """⭐ 알아서 고르기: the report's first candidate. A report that offers none waits for the owner."""
        if not run.node(node_id).auto_pick or run.states[node_id] is not NodeState.WAITING:
            return
        offered = candidates(task.result or "")
        if offered:
            run.hand_off(node_id, Pick(offered[0].text, offered[0].name, by_app=True))

    def _commit_and_advance(self, run: WorkflowRun, version: int) -> _Changes:
        if not self.runs.save(run, expect=version):
            return _Changes()
        more = self._advance(run)
        return _Changes(run=run, tasks=more.tasks + self._final_report(run))

    def _final_report(self, run: WorkflowRun) -> list[Task]:
        """The run just became done (stored; a run is done once): the 👑 lead writes its final report for the
        📥 보고함 (no lead → none). Not a node (no node_id): it never moves the run."""
        if run.status is not RunStatus.DONE:
            return []
        writer = next((m for m in self.members.members_of(run.office_id) if m.is_lead), None)
        if writer is None:
            return []
        done = [t for t in self.tasks.list_by_run(run.id) if t.status is TaskStatus.DONE]  # type: ignore[arg-type]
        order = [i for i in run.order() if run.states[i] is not NodeState.PASSED]  # 🔀 안 감 steps did no work
        steps = []
        for node_id in order:
            last = [t for t in done if t.node_id == node_id][-1:]
            who = self.members.find(last[0].employee_id) if last else None
            after = tuple(order.index(p) + 1 for p in run.parents(node_id) if p in order)
            result = (last[0].result or "") if last else ""
            steps.append(brief.StepReport(who.name if who else "?", run.node(node_id).prompt, result, after))
        prompt = brief.workflow_report_prompt(run, steps)
        return [self.tasks.add(Task.assign(run.office_id, writer.id, prompt, TaskKind.REPORT, run_id=run.id))]

    async def _announce(self, done: _Changes) -> None:
        events: list[DomainEvent] = []
        if done.run is not None:
            events.append(RunChanged(run=done.run))
        events += [TaskChanged(task=t) for t in done.tasks]
        if events:
            await self.bus.publish(*events)
        for t in done.tasks:
            self.queue.submit(t.employee_id, t.id)  # type: ignore[arg-type]


# ---------- runs: commands ----------


class StartRun(_Runs):
    """▶ 실행: copy the picture (blanks filled in) and start the first nodes."""

    def __init__(
        self,
        runs: RunRepository,
        tasks: TaskRepository,
        members: MemberDirectory,
        queue: TaskQueue,
        bus: EventBus,
        workflows: WorkflowRepository,
    ) -> None:
        super().__init__(runs, tasks, members, queue, bus)
        self.workflows = workflows

    async def __call__(
        self,
        workflow_id: int,
        inputs: Mapping[str, str],
        schedule_id: Optional[int] = None,
        auto_pick: Optional[bool] = None,
    ) -> RunView:
        wf = _load_workflow(self.workflows, workflow_id)
        present = {m.id for m in self.members.members_of(wf.office_id)}
        run = self.runs.add(WorkflowRun.start(wf, inputs, present, schedule_id, auto_pick))
        done = self._advance(run)
        await self._announce(_Changes(run=run, tasks=done.tasks))
        return run_view(run)


class AdvanceRun(_Runs):
    """A node's task changed: when it ended, the run moves on (next nodes, wait for the owner, done) or stops
    starting new nodes (failed or cancelled)."""

    async def __call__(self, task: Task) -> None:
        if task.run_id is None or task.node_id is None or task.is_active:
            return
        run = self.runs.get(task.run_id)
        if run is None or not run.status.is_active or run.states.get(task.node_id) is not NodeState.RUNNING:
            return  # cancelled, gone or already moved on
        tries = [t.id for t in self.tasks.list_by_run(run.id) if t.node_id == task.node_id]  # type: ignore[arg-type]
        if tries and tries[-1] != task.id:
            return  # an older try of this node
        version = run.version
        self._ended(run, task.node_id, task)
        await self._announce(self._commit_and_advance(run, version))

    async def after_leaving(self, office_id: int, employee_id: int) -> None:
        """Someone left: their queued node tasks were cancelled with no event (a working employee can't leave).
        Their nodes not done yet fail; what others work on now finishes first."""
        for run_id in [r.id for r in self.runs.list_by_status(RunStatus.RUNNING, RunStatus.WAITING)]:
            run = self.runs.get(run_id)  # type: ignore[arg-type]  # fresh: the last announce awaited
            if run is None or run.office_id != office_id:
                continue
            version = run.version
            if run.member_left(employee_id, LEFT) and self.runs.save(run, expect=version):
                await self._announce(_Changes(run=run))

    def after_restart(self) -> list[Task]:
        """At startup, after RecoverWork failed what was running (no browser yet: nothing to announce). A node
        whose task ended before the run heard of it moves the run on now (the cut-off one counts as failed); one
        still queued goes on by itself; no task at all → that node fails. 🔀 a path the app was picking is left to
        the owner. Returns the tasks to queue."""
        started: list[Task] = []
        for run in self.runs.list_by_status(RunStatus.RUNNING):
            version = run.version
            tasks = self.tasks.list_by_run(run.id)  # type: ignore[arg-type]
            for node_id, state in list(run.states.items()):
                if state is NodeState.CHOOSING:  # 🔀 the app's pick was cut off: the owner picks
                    run.to_owner(node_id)
                if state is not NodeState.RUNNING:
                    continue
                tries = [t for t in tasks if t.node_id == node_id]
                if not tries:
                    run.node_failed(node_id, RESTARTED)
                elif not tries[-1].is_active:
                    self._ended(run, node_id, tries[-1])
            for node_id, state in list(run.states.items()):
                if state is NodeState.CHOOSING:  # 🔀 a 갈림길 step that ended just now: nobody announces it yet
                    run.to_owner(node_id)
            if run.version != version:
                started += self._commit_and_advance(run, version).tasks
            else:
                started += self._advance(run).tasks  # stored but never started (cut off right after ▶)
        return started


class HandOffNode(_Runs):
    """▶ 넘기기: the owner saw a node's result; the nodes after it may start."""

    async def __call__(self, run_id: int, node_id: str, choice: Optional[ChoiceIn] = None) -> RunView:
        run = _load_run(self.runs, run_id)
        version = run.version
        run.hand_off(node_id, self._picked(run, node_id, choice) if choice else None)
        if not self.runs.save(run, expect=version):
            raise Conflict(CHANGED)
        done = self._advance(run)
        await self._announce(_Changes(run=run, tasks=done.tasks + self._final_report(run)))
        return run_view(run)

    def _picked(self, run: WorkflowRun, node_id: str, choice: ChoiceIn) -> Pick:
        """A number means the report it was shown from (`task_id`): read again here, never taken from the request."""
        if choice.number is None:
            return Pick.written(choice.text)
        task = _last_done(self.tasks.list_by_run(run.id), node_id)  # type: ignore[arg-type]
        if task is None or task.id != choice.task_id:
            raise Conflict("그사이 결과가 바뀌었어요. 새 후보를 보고 골라 주세요.")
        offered = candidates(task.result or "")
        if not 1 <= choice.number <= len(offered):
            raise Invalid("고를 수 있는 후보가 아니에요.")
        one = offered[choice.number - 1]
        return Pick(one.text, one.name)


class PickAgain(HandOffNode):
    """🙋 다른 후보로 또 하기: another pick from a finished run's report, as a new run. The steps up to the pick are not
    done again: their results are copied into it."""

    def __init__(  # noqa: PLR0913
        self,
        runs: RunRepository,
        tasks: TaskRepository,
        members: MemberDirectory,
        queue: TaskQueue,
        bus: EventBus,
        workflows: WorkflowRepository,
        found: FoundPages,
    ) -> None:
        super().__init__(runs, tasks, members, queue, bus)
        self.workflows, self.found = workflows, found

    async def __call__(self, run_id: int, node_id: str, choice: Optional[ChoiceIn] = None) -> RunView:
        source = _load_run(self.runs, run_id)
        if choice is None:
            raise Invalid(PICK_ONE)
        recipe = self.workflows.get(source.workflow_id) if source.workflow_id is not None else None
        pick = self._picked(source, node_id, choice)
        run, kept = source.pick_again(node_id, pick, self._present(source), recipe)
        others = _same_research(self.runs, source)
        if source.workflow_id is not None:
            others += self.runs.list_unfinished(source.workflow_id)
        if _working(others):
            raise Conflict(BUSY)  # both would write the same files
        run = self.runs.add(run)
        self.found.take_over(run_key(run.id or 0, run.created_at), run_key(run_id, source.created_at))
        earlier = self.tasks.list_by_run(run_id)
        for i in kept:
            done = _last_done(earlier, i)
            if done is not None:
                self.tasks.save(self.tasks.add(done.taken_over(run.id or 0)))  # save: its diary line
        more = self._advance(run)
        await self._announce(_Changes(run=run, tasks=more.tasks + self._final_report(run)))
        return run_view(run)


class RetryRun(_Runs):
    """🔁 실패한 곳부터 다시: the failed nodes run again (with the same earlier results)."""

    async def __call__(self, run_id: int) -> RunView:
        run = _load_run(self.runs, run_id)
        version = run.version
        run.retry(self._present(run))
        if _working(r for r in _same_research(self.runs, run) if r.id != run.id):
            raise Conflict(BUSY_AGAIN)  # 🙋 both would write the same files
        if not self.runs.save(run, expect=version):
            raise Conflict(CHANGED)
        done = self._advance(run)
        await self._announce(_Changes(run=run, tasks=done.tasks))
        return run_view(run)


class CancelRun:
    """■ 그만하기: the run ends; its node tasks still waiting or working are cancelled."""

    def __init__(self, runs: RunRepository, tasks: TaskRepository, cancel: CancelTask, bus: EventBus) -> None:
        self.runs, self.tasks, self.cancel, self.bus = runs, tasks, cancel, bus

    async def __call__(self, run_id: int) -> RunView:
        run = _load_run(self.runs, run_id)
        version = run.version
        run.cancel()
        if not self.runs.save(run, expect=version):  # cancelled first: what ends from now on moves nothing
            raise Conflict(CHANGED)
        await self.bus.publish(RunChanged(run=run))
        for task in self.tasks.list_by_run(run_id):
            if task.is_active:
                await self._stop(task.id)  # type: ignore[arg-type]
        return run_view(run)

    async def _stop(self, task_id: int) -> None:
        # a task whose claude is just spawning can't be stopped for a moment: try again briefly
        for _ in range(CANCEL_TRIES):
            try:
                return await self.cancel(task_id)
            except NotFound:
                return  # gone meanwhile (its office closed): nothing to stop
            except Conflict:
                await asyncio.sleep(0.1)
        log.warning("task %s kept running after its workflow run was cancelled", task_id)


class RateRun:
    """📋 👍 / ✏️ / 👎 on a finished run's 결과물."""

    def __init__(self, runs: RunRepository, bus: EventBus) -> None:
        self.runs, self.bus = runs, bus

    async def __call__(self, run_id: int, rating: Optional[str]) -> RunView:
        run = _load_run(self.runs, run_id)
        try:
            value = Rating(rating) if rating is not None else None
        except ValueError:
            raise Invalid("평가는 used, edited, unused 중 하나예요.") from None
        version = run.version
        run.rate(value)
        if not self.runs.save(run, expect=version):
            raise Conflict(CHANGED)
        await self.bus.publish(RunChanged(run=run))
        return run_view(run)


class ListRuns:
    def __init__(self, runs: RunRepository) -> None:
        self.runs = runs

    def __call__(self, office_id: int) -> list[RunView]:
        return [run_view(r) for r in self.runs.list_by_office(office_id, MAX_LISTED)]


@dataclass(frozen=True)
class ResultItem:
    run_id: int
    title: str  # read from the result (agent output: text only)
    recipe: str
    workflow_id: Optional[int]
    scheduled: bool
    rating: Optional[str]
    created_at: Optional[str]


@dataclass(frozen=True)
class ResultPage:
    items: list[ResultItem]
    next: Optional[int]  # send as `before` for what follows; None: that was all


class ListResults:
    """🎁 결과물 보관함: finished runs with a 결과물, newest first, by the title read from it (✏️ the owner's
    version when there is one)."""

    def __init__(self, runs: RunRepository, tasks: TaskRepository, edits: ResultEditRepository) -> None:
        self.runs, self.tasks, self.edits = runs, tasks, edits

    def __call__(self, office_id: int, query: str = "", before: Optional[int] = None) -> ResultPage:
        items: list[ResultItem] = []
        while runs := self.runs.list_done(office_id, before, RESULTS_READ):
            ids = [r.id for r in runs if r.id is not None]
            results, edits = self.tasks.results_of_runs(ids), self.edits.of_runs(ids)
            for r in runs:
                before = r.id or 0
                edit = edits.get(before)
                result = edit.text if edit else results.get((before, r.result_node() or ""), "")
                title = result_title(result) or r.title
                if not result.strip() or not matches(query, title, r.title):
                    continue
                if len(items) == RESULTS_SHOWN:  # one more than fits: there is a next page, from this one on
                    return ResultPage(items, before + 1)
                rating = r.rating.value if r.rating else None
                scheduled = r.schedule_id is not None
                items.append(ResultItem(before, title, r.title, r.workflow_id, scheduled, rating, iso(r.created_at)))
        return ResultPage(items, None)


class GetRun:
    def __init__(self, runs: RunRepository, tasks: TaskRepository, edits: ResultEditRepository) -> None:
        self.runs, self.tasks, self.edits = runs, tasks, edits

    def __call__(self, run_id: int) -> RunDetail:
        run = _load_run(self.runs, run_id)
        tasks = self.tasks.list_by_run(run_id)
        waiting = [n.id for n in run.nodes if n.choose and run.states[n.id] is NodeState.WAITING]
        to_pick = [ToPickView(i, t.id or 0, _offers(t)) for i in waiting if (t := _last_done(tasks, i))]
        again = []
        if ids := run.can_pick_again():
            family = _same_research(self.runs, run)
            for i in ids:
                if t := _last_done(tasks, i):
                    picked = [r.picked[i].text for r in family if i in r.picked and not r.picked[i].own]
                    again.append(ToPickView(i, t.id or 0, _offers(t, picked)))
        edited = edited_view(self.edits.get(run_id))
        return RunDetail(run_view(run), [task_view(t) for t in tasks], to_pick, again, edited)


class ClearOfficeWorkflows:
    """The office closed: its workflows, schedules, runs and their work go."""

    def __init__(
        self, workflows: WorkflowRepository, runs: RunRepository, tasks: TaskRepository, schedules: ScheduleRepository
    ) -> None:
        self.workflows, self.runs, self.tasks, self.schedules = workflows, runs, tasks, schedules

    def __call__(self, office_id: int) -> None:
        self.schedules.delete_by_office(office_id)
        self.workflows.delete_by_office(office_id)
        self.runs.delete_by_office(office_id)
        self.tasks.delete_run_work(office_id)
