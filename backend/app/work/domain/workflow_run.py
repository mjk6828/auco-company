"""One run of a 🧩 workflow: a copy of its picture (blanks filled in) and where every node is.

A node starts when every node before it is done. Its result goes to the next nodes only as a data block
(`meeting_brief.workflow_prompt`). When a node fails the run starts nothing new; what already works finishes, then
the run stops and the owner may retry the failed nodes. Pure Python."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum
from typing import Optional

from ...shared.domain import Conflict, Invalid, utcnow
from .workflow import Edge, Node, Workflow, parents, topological

MAX_FAILURE = 300


class NodeState(str, Enum):
    PENDING = "pending"  # waits for the nodes before it
    RUNNING = "running"  # its task is queued or working
    WAITING = "waiting"  # done; the owner looks at the result before the next nodes start
    DONE = "done"
    FAILED = "failed"
    SKIPPED = "skipped"  # the run was cancelled before this node finished


class Rating(str, Enum):
    """📋 the owner's word on a finished run's 결과물: the record that later suggests a higher 발행 단계."""

    USED = "used"  # 👍 그대로 썼어요
    EDITED = "edited"  # ✏️ 고쳐서 썼어요
    UNUSED = "unused"  # 👎 못 썼어요


class RunStatus(str, Enum):
    RUNNING = "running"  # something works, or can start
    WAITING = "waiting"  # nothing works: a node waits for the owner's ✋ check
    DONE = "done"
    FAILED = "failed"  # a node failed (or its employee left) and nothing works any more
    CANCELLED = "cancelled"

    @property
    def is_active(self) -> bool:
        return self in (RunStatus.RUNNING, RunStatus.WAITING)


@dataclass
class WorkflowRun:
    """Aggregate root: one run, from ▶ to the last node (or the owner's ■)."""

    office_id: int
    workflow_id: Optional[int]  # None: the workflow was deleted (the run's own copy stays readable)
    title: str
    nodes: tuple[Node, ...]
    edges: tuple[Edge, ...]
    inputs: dict[str, str] = field(default_factory=dict)
    states: dict[str, NodeState] = field(default_factory=dict)
    status: RunStatus = RunStatus.RUNNING
    failure: Optional[str] = None
    schedule_id: Optional[int] = None  # ⏰ started by this schedule (None: by the owner's ▶)
    deliverable: Optional[str] = None  # 📋 the node whose result is the 결과물 (fixed when the run starts)
    rating: Optional[Rating] = None
    version: int = 1  # bumped by every change: the repository's conditional save checks it
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)
    updated_at: datetime = field(default_factory=utcnow)

    @classmethod
    def start(
        cls, workflow: Workflow, inputs: Mapping[str, str], members: set[int], schedule_id: Optional[int] = None
    ) -> WorkflowRun:
        nodes, values = workflow.filled(inputs, members)  # the values as cleaned and checked, not as sent
        run = cls(
            office_id=workflow.office_id,
            workflow_id=workflow.id,
            title=workflow.title,
            nodes=nodes,
            edges=workflow.edges,
            inputs=values,
            states={n.id: NodeState.PENDING for n in nodes},
            schedule_id=schedule_id,
            deliverable=workflow.result_node(),
        )
        run._settle()
        return run

    # ---------- reading ----------

    def node(self, node_id: str) -> Node:
        for n in self.nodes:
            if n.id == node_id:
                return n
        raise Invalid("워크플로우에 없는 노드예요.")

    def parents(self, node_id: str) -> list[str]:
        return parents(self.edges, node_id)

    def order(self) -> list[str]:
        return topological(self.nodes, self.edges) or [n.id for n in self.nodes]

    def ready(self) -> list[str]:
        """Nodes to start now: pending, every node before them done, and nothing has failed."""
        if self.status is not RunStatus.RUNNING or NodeState.FAILED in self.states.values():
            return []
        return [
            i
            for i in self.order()
            if self.states[i] is NodeState.PENDING and all(self.states[p] is NodeState.DONE for p in self.parents(i))
        ]

    def still_to_run(self) -> set[int]:
        """Employees of the nodes not done yet (a retry would run the failed ones again)."""
        todo = (NodeState.PENDING, NodeState.RUNNING, NodeState.FAILED)
        return {n.employee_id for n in self.nodes if self.states[n.id] in todo and n.employee_id is not None}

    # ---------- the run ----------

    def begin(self, node_id: str) -> None:
        """Its task was queued."""
        self._expect(node_id, NodeState.PENDING)
        self.states[node_id] = NodeState.RUNNING
        self._touch()

    def node_done(self, node_id: str) -> None:
        self._expect(node_id, NodeState.RUNNING)
        self.states[node_id] = NodeState.WAITING if self.node(node_id).confirm else NodeState.DONE
        self._settle()

    def node_failed(self, node_id: str, reason: str) -> None:
        self._expect(node_id, NodeState.RUNNING)
        self.states[node_id] = NodeState.FAILED
        self._fail(reason)

    def hand_off(self, node_id: str) -> None:
        """▶ 넘기기: the owner saw the node's result; the nodes after it may start. Also while the run is stopped
        (another node failed): the check is done, and a retry then goes on from there."""
        if self.status in (RunStatus.DONE, RunStatus.CANCELLED):
            raise Conflict("이미 끝난 워크플로우예요.")
        if self.states.get(node_id) is not NodeState.WAITING:
            raise Conflict("결과를 확인하고 넘길 차례가 아니에요.")
        self.states[node_id] = NodeState.DONE
        self._settle()

    def member_left(self, employee_id: int, reason: str) -> bool:
        """Someone left: their nodes not done yet can't run (their queued task was cancelled with them). What
        others work on finishes. True if the run changed."""
        if not self.status.is_active:
            return False
        theirs = [
            n.id
            for n in self.nodes
            if n.employee_id == employee_id and self.states[n.id] in (NodeState.PENDING, NodeState.RUNNING)
        ]
        if not theirs:
            return False
        for i in theirs:
            self.states[i] = NodeState.FAILED
        self._fail(reason)
        return True

    def retry(self, members: set[int]) -> None:
        """🔁 실패한 곳부터 다시: the failed nodes run again (everyone still to run must work here)."""
        if self.status is not RunStatus.FAILED:
            raise Conflict("멈춘 워크플로우만 다시 할 수 있어요.")
        if not self.still_to_run() <= members:
            raise Conflict("남은 노드의 직원이 사무실에 없어요. 워크플로우에서 직원을 바꿔 새로 실행해 주세요.")
        for i, s in self.states.items():
            if s is NodeState.FAILED:
                self.states[i] = NodeState.PENDING
        self.status, self.failure = RunStatus.RUNNING, None
        self._settle()

    def cancel(self) -> list[str]:
        """■ 그만하기. Returns the nodes whose task should be cancelled now."""
        if self.status in (RunStatus.DONE, RunStatus.CANCELLED):
            raise Conflict("이미 끝난 워크플로우예요.")
        working = [i for i, s in self.states.items() if s is NodeState.RUNNING]
        for i, s in self.states.items():
            if s in (NodeState.PENDING, NodeState.RUNNING):
                self.states[i] = NodeState.SKIPPED
            elif s is NodeState.WAITING:
                self.states[i] = NodeState.DONE  # its work was done
        self.status = RunStatus.CANCELLED
        self._touch()
        return working

    # ---------- helpers ----------

    def _settle(self) -> None:
        """The run's status from its nodes."""
        states = set(self.states.values())
        if states == {NodeState.DONE}:
            self.status = RunStatus.DONE
        elif NodeState.RUNNING in states:
            self.status = RunStatus.RUNNING
        elif NodeState.FAILED in states:
            self.status = RunStatus.FAILED
        elif NodeState.WAITING in states and not self._can_start():
            self.status = RunStatus.WAITING
        else:
            self.status = RunStatus.RUNNING
        self._touch()

    def _can_start(self) -> bool:
        return any(
            s is NodeState.PENDING and all(self.states[p] is NodeState.DONE for p in self.parents(i))
            for i, s in self.states.items()
        )

    def _fail(self, reason: str) -> None:
        if self.failure is None:  # the first reason is the one to show
            reason = " ".join(reason.split())
            self.failure = reason if len(reason) <= MAX_FAILURE else reason[: MAX_FAILURE - 1] + "…"
        self._settle()

    def _expect(self, node_id: str, state: NodeState) -> None:
        self.node(node_id)
        if self.states[node_id] is not state:
            raise Conflict(f"노드 상태가 '{self.states[node_id].value}'라서 할 수 없어요.")
        if not self.status.is_active:
            raise Conflict("이미 멈춘 워크플로우예요.")

    def rate(self, rating: Optional[Rating]) -> None:
        """👍 / ✏️ / 👎 on a finished run (None takes it back)."""
        if self.status is not RunStatus.DONE:
            raise Conflict("끝까지 마친 실행만 평가할 수 있어요.")
        self.rating = rating
        self._touch()

    def _touch(self) -> None:
        self.version += 1
        self.updated_at = utcnow()
