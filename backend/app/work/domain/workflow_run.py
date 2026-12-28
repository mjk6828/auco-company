"""One run of a 🧩 workflow: a copy of its picture (blanks filled in) and where every node is.

A node starts when every node before it is done. Its result goes to the next nodes only as a data block
(`meeting_brief.workflow_prompt`). When a node fails the run starts nothing new; what already works finishes, then
the run stops and the owner may retry the failed nodes.

🔀 갈림길: when a node whose arrows out carry conditions is done (after the owner's ▶ if it has ✋), it is
`choosing`: the app picks one of its paths (`choose`, by "app"); if the app can't, it is `pick` and the owner picks
(by "owner"). A forward path starts its step; steps reached only through the paths not taken are `passed` (안 감).
A ↩ 다시 path sends its target and every step up to the 갈림길 node back to pending (`between`); the target then
gets the 갈림길 node's result as feedback. Each ↩ arrow is taken at most MAX_ROUNDS times, and a run never runs more
than (nodes × MAX_RUNS_PER_NODE) steps in all. Every pick is kept in `choices`. Pure Python."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime
from enum import Enum
from typing import Any, Optional

from ...shared.domain import Conflict, Invalid, iso, utcnow
from ...shared.prompt_blocks import visible_text
from . import grants as step_grants
from .workflow import STEP_GONE, Edge, Node, Workflow, after, between, forward, is_branch, parents, topological

MAX_FAILURE = 300
MAX_OWN_PICK = 200  # 🙋 직접 적기
PICK_ONE = "하나를 고르거나 직접 적어 주세요."
NOT_OVER = "아직 끝나지 않은 실행이에요. 끝난 뒤에 다시 골라 주세요."
MEMBERS_GONE = "남은 노드의 직원이 사무실에 없어요. 워크플로우에서 직원을 바꿔 새로 실행해 주세요."
NOT_PICKED = "고르지 않아서 다음 예약 때 넘어갔어요."
MAX_ROUNDS = 2  # ↩ times one 다시 arrow may be taken in a run
MAX_RUNS_PER_NODE = 3  # a run runs at most (nodes × this) steps, ↩ included
MAX_REASON = 200
NOT_CHOOSING = "길을 고를 차례가 아니에요."
NOT_A_PATH = "고를 수 있는 길이 아니에요."
NO_ROUNDS_LEFT = "다시 하기를 다 써서 다음 길로 가요."
ONLY_OTHERWISE = "조건 길이 남지 않아 '그 밖에' 길로 가요."


class NodeState(str, Enum):
    PENDING = "pending"  # waits for the nodes before it
    RUNNING = "running"  # its task is queued or working
    WAITING = "waiting"  # done; the owner looks at the result before the next nodes start
    DONE = "done"
    FAILED = "failed"
    SKIPPED = "skipped"  # the run was cancelled before this node finished
    CHOOSING = "choosing"  # 🔀 done; the app is picking which of its paths to take
    PICK = "pick"  # 🔀 done; the app could not pick a path: the owner picks
    PASSED = "passed"  # 🔀 안 감: only reached through paths not taken


class Rating(str, Enum):
    """📋 the owner's word on a finished run's 결과물: the record that later suggests a higher 발행 단계."""

    USED = "used"  # 👍 그대로 썼어요
    EDITED = "edited"  # ✏️ 고쳐서 썼어요
    UNUSED = "unused"  # 👎 못 썼어요


class RunStatus(str, Enum):
    RUNNING = "running"  # something works, can start, or the app is picking a path
    WAITING = "waiting"  # nothing works: a node waits for the owner's ✋ check or 🔀 pick
    DONE = "done"
    FAILED = "failed"  # a node failed (or its employee left) and nothing works any more
    CANCELLED = "cancelled"

    @property
    def is_active(self) -> bool:
        return self in (RunStatus.RUNNING, RunStatus.WAITING)


@dataclass(frozen=True)
class Pick:
    """🙋 `text`: a candidate from the step's report (agent output), or the owner's own line (`own`)."""

    text: str
    name: str
    own: bool = False
    by_app: bool = False  # ⭐ the app took the first candidate (`Node.auto_pick`)

    @classmethod
    def written(cls, text: str) -> Pick:
        line = " ".join(visible_text(text).split())
        if not line:
            raise Invalid(PICK_ONE)
        if len(line) > MAX_OWN_PICK:
            raise Invalid(f"직접 적기는 {MAX_OWN_PICK}자까지예요.")
        return cls(line, line, own=True)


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
    rounds: dict[str, int] = field(default_factory=dict)  # ↩ "source>target" → times taken
    # 🔀 every pick: {node, source, target (None: no path, the run goes on), again, when, by: app|owner, reason, at}
    choices: list[dict[str, Any]] = field(default_factory=list)
    picked: dict[str, Pick] = field(default_factory=dict)  # 🙋 step → what the owner picked from its report
    again_of: Optional[int] = None  # 🙋 다른 후보로 또 하기: the run that did the steps before the pick
    version: int = 1  # bumped by every change: the repository's conditional save checks it
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)
    updated_at: datetime = field(default_factory=utcnow)

    @classmethod
    def start(
        cls,
        workflow: Workflow,
        inputs: Mapping[str, str],
        members: set[int],
        schedule_id: Optional[int] = None,
        auto_pick: Optional[bool] = None,  # ⭐ for this run only (None: as the recipe says)
    ) -> WorkflowRun:
        nodes, values = workflow.filled(inputs, members)  # the values as cleaned and checked, not as sent
        if auto_pick is not None:
            nodes = tuple(replace(n, auto_pick=auto_pick) if n.choose else n for n in nodes)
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

    # ---------- 🙋 다른 후보로 또 하기 (docs/specs/2026-12-26-pick-again.md) ----------

    def can_pick_again(self) -> list[str]:
        """The 🙋 steps whose report is there to pick from again, once the run is over (or stopped)."""
        if self.status.is_active:
            return []
        done = [i for i in self.order() if self.node(i).choose and self.states[i] is NodeState.DONE]
        return [i for i in done if after(self.edges, i)]  # a last step's pick leads nowhere

    def pick_again(
        self, node_id: str, pick: Pick, members: set[int], recipe: Optional[Workflow]
    ) -> tuple[WorkflowRun, list[str]]:
        """A new run of this one's picture that goes on from another pick, and the steps whose results it takes over:
        the 🙋 step and the finished ones not after it. Every step after it runs from the start. This run stays.
        🔑 only what its steps and the recipe as it is now both allow: a grant taken back stays taken back."""
        self.node(node_id)
        if self.status.is_active:
            raise Conflict(NOT_OVER)
        if node_id not in self.can_pick_again():
            raise Conflict("다시 고를 수 있는 단계가 아니에요.")
        later = after(self.edges, node_id) - {node_id}
        worked = (NodeState.DONE, NodeState.PASSED, NodeState.WAITING, NodeState.CHOOSING, NodeState.PICK)
        kept = {i for i, s in self.states.items() if s in worked and i not in later and i != node_id}
        now = {(n.id, n.employee_id): n.grants for n in recipe.nodes} if recipe else {}
        run = WorkflowRun(
            office_id=self.office_id,
            workflow_id=self.workflow_id,
            title=self.title,
            nodes=tuple(
                replace(n, grants=tuple(g for g in n.grants if g in now.get((n.id, n.employee_id), ())))
                for n in self.nodes
            ),
            edges=self.edges,
            inputs=dict(self.inputs),
            states={i: s if i in kept else NodeState.PENDING for i, s in self.states.items()},
            deliverable=self.deliverable,
            rounds={k: v for k, v in self.rounds.items() if any(e.key == k and e.source in kept for e in self.edges)},
            choices=[dict(c) for c in self.choices if c["node"] in kept],
            picked={i: p for i, p in self.picked.items() if i in kept},
            again_of=self.again_of or self.id,
        )
        for i in kept:
            run.states[i] = self._left_at(i)
        run.states[node_id] = NodeState.WAITING
        run.hand_off(node_id, pick)
        if not run.still_to_run() <= members:
            raise Conflict(MEMBERS_GONE)
        return run, [i for i in run.order() if i == node_id or (i in kept and run.states[i] is not NodeState.PASSED)]

    def _left_at(self, node_id: str) -> NodeState:
        """Where a step whose work is done really was. ■ (and ⏰ moving on) marks one that still waited for the owner's
        ✋ check, 🙋 pick or 🔀 path as done: a run that goes on from here asks for it."""
        state = self.states[node_id]
        if state is NodeState.CHOOSING:
            return NodeState.PICK
        if state is not NodeState.DONE:
            return state
        node = self.node(node_id)
        last = next((c for c in reversed(self.choices) if c["node"] == node_id), None)
        chosen = last is not None and not last.get("again")
        # a step after it that got to work shows it was handed on (one cut off at work doesn't: it is asked again)
        idle = (NodeState.PENDING, NodeState.SKIPPED, NodeState.PASSED)
        went_on = chosen or any(e.source == node_id and self.states[e.target] not in idle for e in forward(self.edges))
        if node.choose and node_id not in self.picked:
            return NodeState.WAITING
        if node.confirm and not node.choose and self.status is RunStatus.CANCELLED and not went_on:
            return NodeState.WAITING
        return NodeState.PICK if is_branch(self.edges, node_id) and not chosen else state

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
        """Nodes to start now: pending, every node before them done (or 안 감), and nothing has failed."""
        if self.status is not RunStatus.RUNNING or NodeState.FAILED in self.states.values():
            return []
        return [i for i in self.order() if self._startable(i)]

    def still_to_run(self) -> set[int]:
        """Employees of the nodes not done yet (a retry would run the failed ones again)."""
        todo = (NodeState.PENDING, NodeState.RUNNING, NodeState.FAILED)
        return {n.employee_id for n in self.nodes if self.states[n.id] in todo and n.employee_id is not None}

    # ---------- 🔀 갈림길 ----------

    def edge(self, source: str, target: Optional[str]) -> Optional[Edge]:
        return next((e for e in self.edges if e.source == source and e.target == target), None)

    def runs_used(self) -> int:
        """Steps run so far as the picture goes: every node once, plus the ones each ↩ taken sent back."""
        extra = 0
        for c in self.choices:
            e = self.edge(c["node"], c.get("target")) if c.get("again") else None
            if e is not None:
                extra += len(between(self.edges, e))
        return len(self.nodes) + extra

    def paths(self, node_id: str) -> list[Edge]:
        """The paths a 갈림길 node can take now: its forward arrows, and its ↩ arrows not used up."""
        room = len(self.nodes) * MAX_RUNS_PER_NODE - self.runs_used()
        out = []
        for e in self.edges:
            if e.source != node_id or not e.conditional:
                continue
            if e.again and (self.rounds.get(e.key, 0) >= MAX_ROUNDS or len(between(self.edges, e)) > room):
                continue
            out.append(e)
        return out

    def choosing(self) -> list[str]:
        """🔀 nodes waiting for a path (the app's or the owner's pick)."""
        return [i for i in self.order() if self.states[i] in (NodeState.CHOOSING, NodeState.PICK)]

    def picks(self, node_id: str) -> int:
        """How many times a path was picked for this node: names the round a pick is for."""
        return sum(1 for c in self.choices if c["node"] == node_id)

    def ends_here(self, node_id: str) -> bool:
        """No forward arrow out: "none of the paths" means the run just goes on without it."""
        return not any(e.source == node_id for e in forward(self.edges))

    def choose(self, node_id: str, edge: Optional[Edge], by: str, reason: str = "") -> None:
        """🔀 take `edge` (one of `paths`), or None when the node has no forward arrow (no ↩: go on)."""
        if self.status in (RunStatus.DONE, RunStatus.CANCELLED):
            raise Conflict("이미 끝난 워크플로우예요.")
        state = self.states.get(node_id)
        if state not in (NodeState.CHOOSING, NodeState.PICK) or (by == "app" and state is not NodeState.CHOOSING):
            raise Conflict(NOT_CHOOSING)
        if edge is None:
            if not self.ends_here(node_id):
                raise Invalid(NOT_A_PATH)
        elif edge not in self.paths(node_id):
            raise Invalid(NOT_A_PATH)
        self._take(node_id, edge, by, reason)
        self._settle()

    def result_node(self) -> Optional[str]:
        """The node whose result is the 결과물: the one fixed at start, unless 🔀 it was not taken (안 감) — then
        the last step that was done."""
        if self.deliverable is not None and self.states.get(self.deliverable) is not NodeState.PASSED:
            return self.deliverable
        done = [i for i in self.order() if self.states.get(i) is NodeState.DONE]
        return done[-1] if done else (self.deliverable or (self.order()[-1] if self.nodes else None))

    def to_owner(self, node_id: str) -> None:
        """🔀 the app could not pick: the owner picks."""
        self._expect(node_id, NodeState.CHOOSING)
        self.states[node_id] = NodeState.PICK
        self._settle()

    def feedback_from(self, node_id: str) -> Optional[str]:
        """↩ the 갈림길 node whose result this node must take in, when it runs again because of a ↩ to it (the
        last ↩ that sent it back went to it)."""
        for c in reversed(self.choices):
            e = self.edge(c["node"], c.get("target")) if c.get("again") else None
            if e is not None and node_id in between(self.edges, e):
                return e.source if e.target == node_id else None
        return None

    def _take(self, node_id: str, edge: Optional[Edge], by: str, reason: str) -> None:
        text = " ".join(visible_text(reason).split())
        self.choices.append(
            {
                "node": node_id,
                "source": node_id,
                "target": edge.target if edge else None,
                "again": bool(edge and edge.again),
                "when": edge.when if edge else "",
                "otherwise": bool(edge and edge.otherwise),
                "by": by,
                "reason": text if len(text) <= MAX_REASON else text[: MAX_REASON - 1] + "…",
                "at": iso(utcnow()),
            }
        )
        if edge is not None and edge.again:
            self.rounds[edge.key] = self.rounds.get(edge.key, 0) + 1
            for i in between(self.edges, edge):
                self.states[i] = NodeState.PENDING
                self.picked.pop(i, None)  # 🙋 asked again (or not taken this time)
        else:
            self.states[node_id] = NodeState.DONE

    def _work_done(self, node_id: str) -> None:
        """A node's work is done (and checked, if ✋): a 갈림길 node waits for its path."""
        if not is_branch(self.edges, node_id):
            self.states[node_id] = NodeState.DONE
            return
        paths = self.paths(node_id)
        if any(not e.otherwise for e in paths):
            self.states[node_id] = NodeState.CHOOSING
            return
        used_up = any(e.source == node_id and e.again for e in self.edges)
        # nothing to ask: the 그 밖에 path, or (only ↩ arrows, used up) the run goes on
        self._take(node_id, next(iter(paths), None), "app", NO_ROUNDS_LEFT if used_up else ONLY_OTHERWISE)

    def _dead(self) -> set[tuple[str, str]]:
        """Forward arrows that will not be taken: out of an 안 감 node, or a decided 갈림길 node's other paths."""
        out = set()
        for e in forward(self.edges):
            state = self.states[e.source]
            if state is NodeState.PASSED:
                out.add((e.source, e.target))
            elif state is NodeState.DONE and is_branch(self.edges, e.source):
                last = next((c for c in reversed(self.choices) if c["node"] == e.source), None)
                if last is None or last.get("again") or last.get("target") != e.target:
                    out.add((e.source, e.target))
        return out

    def _pass_by(self) -> None:
        """🔀 pending nodes every arrow into which won't be taken are 안 감; 안 감 ones with a live arrow again
        (their 갈림길 runs again after a ↩) wait again."""
        for i in self.order():
            if self.states[i] not in (NodeState.PENDING, NodeState.PASSED):
                continue
            into = [(e.source, e.target) for e in forward(self.edges) if e.target == i]
            dead = self._dead()
            gone = bool(into) and all(x in dead for x in into)
            self.states[i] = NodeState.PASSED if gone else NodeState.PENDING

    def _startable(self, node_id: str) -> bool:
        return self.states[node_id] is NodeState.PENDING and all(
            self.states[p] in (NodeState.DONE, NodeState.PASSED) for p in self.parents(node_id)
        )

    # ---------- the run ----------

    def begin(self, node_id: str) -> None:
        """Its task was queued."""
        self._expect(node_id, NodeState.PENDING)
        self.states[node_id] = NodeState.RUNNING
        self._touch()

    def node_done(self, node_id: str) -> None:
        self._expect(node_id, NodeState.RUNNING)
        if self.node(node_id).confirm:
            self.states[node_id] = NodeState.WAITING
        else:
            self._work_done(node_id)
        self._settle()

    def node_failed(self, node_id: str, reason: str) -> None:
        self._expect(node_id, NodeState.RUNNING)
        self.states[node_id] = NodeState.FAILED
        self._fail(reason)

    def hand_off(self, node_id: str, pick: Optional[Pick] = None) -> None:
        """▶ 넘기기: the owner saw the node's result; the nodes after it may start. Also while the run is stopped
        (another node failed): the check is done, and a retry then goes on from there."""
        if self.status in (RunStatus.DONE, RunStatus.CANCELLED):
            raise Conflict("이미 끝난 워크플로우예요.")
        if self.states.get(node_id) is not NodeState.WAITING:
            raise Conflict("결과를 확인하고 넘길 차례가 아니에요.")
        if self.node(node_id).choose:
            if pick is None:
                raise Invalid(PICK_ONE)
            self.picked[node_id] = pick
            if not pick.by_app:  # the owner picks in this run: a ↩ back to here asks them again, ⭐ or not
                self.nodes = tuple(replace(n, auto_pick=False) if n.id == node_id else n for n in self.nodes)
        elif pick is not None:
            raise Invalid("고르는 단계가 아니에요.")
        self._work_done(node_id)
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
            raise Conflict(MEMBERS_GONE)
        for i, s in self.states.items():
            if s is NodeState.FAILED:
                self.states[i] = NodeState.PENDING
        self.status, self.failure = RunStatus.RUNNING, None
        self._settle()

    def only_waits_for_a_pick(self) -> bool:
        """Nothing works, failed or waits for anything but a 🙋 pick."""
        waiting = [i for i, s in self.states.items() if s in (NodeState.WAITING, NodeState.PICK)]
        return self.status is RunStatus.WAITING and all(
            self.states[i] is NodeState.WAITING and self.node(i).choose for i in waiting
        )

    def give_up(self) -> None:
        """⏰ the next scheduled run is here and nobody picked: yesterday's news is not waited for."""
        self.cancel()
        self.failure = NOT_PICKED

    def picked_before(self, node_id: str) -> list[Pick]:
        """🙋 what the owner picked in the steps before this one (however far), in order."""
        before, look = set(), [node_id]
        while look:
            for p in self.parents(look.pop()):
                if p not in before:
                    before.add(p)
                    look.append(p)
        return [self.picked[i] for i in self.order() if i in before and i in self.picked]

    def cancel(self) -> list[str]:
        """■ 그만하기. Returns the nodes whose task should be cancelled now."""
        if self.status in (RunStatus.DONE, RunStatus.CANCELLED):
            raise Conflict("이미 끝난 워크플로우예요.")
        working = [i for i, s in self.states.items() if s is NodeState.RUNNING]
        for i, s in self.states.items():
            if s in (NodeState.PENDING, NodeState.RUNNING):
                self.states[i] = NodeState.SKIPPED
            elif s in (NodeState.WAITING, NodeState.CHOOSING, NodeState.PICK):
                self.states[i] = NodeState.DONE  # its work was done
        self.status = RunStatus.CANCELLED
        self._touch()
        return working

    # ---------- helpers ----------

    def _settle(self) -> None:
        """The run's status from its nodes (안 감 settled first)."""
        if self.status.is_active or self.status is RunStatus.FAILED:
            self._pass_by()
        states = set(self.states.values())
        if states <= {NodeState.DONE, NodeState.PASSED}:
            self.status = RunStatus.DONE
        elif NodeState.RUNNING in states or NodeState.CHOOSING in states:
            self.status = RunStatus.RUNNING
        elif NodeState.FAILED in states:
            self.status = RunStatus.FAILED
        elif states & {NodeState.WAITING, NodeState.PICK} and not self._can_start():
            self.status = RunStatus.WAITING
        else:
            self.status = RunStatus.RUNNING
        self._touch()

    def _can_start(self) -> bool:
        return any(self._startable(i) for i in self.states)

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

    def grant(self, node_id: str, grant: str) -> bool:
        """🔑 "이 단계에서는 늘 허용" also counts for the rest of this run (its copy of the step). False if the step
        had it already. A run never takes grants from its recipe after it started: only this button adds to it."""
        node = self.node(node_id)
        grant = step_grants.check(grant)
        if grant in node.grants:
            return False
        more = step_grants.checked((*node.grants, grant))
        self.nodes = tuple(replace(n, grants=more) if n.id == node_id else n for n in self.nodes)
        self._touch()
        return True

    def grant_all(self, node_id: str, grant: str) -> bool:
        """🔑 "이 레시피의 모든 단계에서 늘 허용", pressed for `node_id`: that step (refused when it has no room), and
        every other one with someone on it and room for it. False if none changed."""
        grant = step_grants.check(grant)
        if grant not in step_grants.FOR_ALL_STEPS:
            raise Invalid("이 허락은 단계마다 따로 더해 주세요.")

        def takes(n: Node) -> bool:
            return n.employee_id is not None and grant not in n.grants and len(n.grants) < step_grants.MAX_GRANTS

        asking = next((n for n in self.nodes if n.id == node_id), None)
        if asking is None:
            raise Invalid(STEP_GONE)
        if grant not in asking.grants and not takes(asking):
            raise Invalid(f"단계마다 허락은 {step_grants.MAX_GRANTS}개까지 둘 수 있어요.")
        if not any(takes(n) for n in self.nodes):
            return False
        self.nodes = tuple(replace(n, grants=(*n.grants, grant)) if takes(n) else n for n in self.nodes)
        self._touch()
        return True

    def rate(self, rating: Optional[Rating]) -> None:
        """👍 / ✏️ / 👎 on a finished run (None takes it back)."""
        if self.status is not RunStatus.DONE:
            raise Conflict("끝까지 마친 실행만 평가할 수 있어요.")
        self.rating = rating
        self._touch()

    def _touch(self) -> None:
        self.version += 1
        self.updated_at = utcnow()
