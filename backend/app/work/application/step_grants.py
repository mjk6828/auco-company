"""🔑 단계 허락 queries: the app's bundles, and 🧪 무인 준비 (where a recipe's recent runs stopped to ask).

Docs: docs/specs/2026-12-22-step-grants.md"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Optional

from ...shared.domain import NotFound
from ..domain import grants
from ..domain.approval import ApprovalRequest, ApprovalStatus
from ..domain.ports import ApprovalRepository, MemberDirectory, RunRepository, WorkflowRepository
from ..domain.workflow import topological
from ..domain.workflow_run import RunStatus
from .use_cases import NO_STEP_GRANTS, LookAt, grant_offer

RUNS_SEEN = 3  # the last finished runs (done or failed) 🧪 looks at
RUNS_LOOKED = 30  # how far back to look for them (cancelled runs are skipped)


@dataclass(frozen=True)
class GrantKindView:
    key: str
    label: str
    about: str
    rules: list[str]  # plain example forms ("git add <파일>"), shown under "자세히" only: not claude rules
    all: bool = False  # may be given to every step at once (the editor's "모든 단계에")


def list_grant_kinds() -> list[GrantKindView]:
    return [
        GrantKindView(k.key, k.label, k.about, list(k.examples), k.key in grants.FOR_ALL_STEPS) for k in grants.KINDS
    ]


@dataclass(frozen=True)
class AskSeen:
    """One kind of question a step asked (the same rule, or the same summary when it has none)."""

    plain: str  # from the agent's input: text only
    summary: str  # from the agent's input: text only
    times: int
    answered: str  # the latest one: allowed / denied / timeout (nobody answered, or the run ended first)
    covered: bool  # the step's grants or the employee's "항상 허용" let it through now
    # what "늘 허용" would add ({grant, label?}); null when covered, nothing can, or the step's employee is no longer
    # the one who asked (a grant is never handed to another employee)
    offer: Optional[dict[str, Any]]
    maybe: bool = False  # 🌐 covered only when a search finds that page again: another address would ask


@dataclass(frozen=True)
class StepSeen:
    node: str
    name: str  # "2. 토리"
    asks: list[AskSeen]


@dataclass(frozen=True)
class ReadinessView:
    runs_seen: int
    status: str  # unknown: never finished a run · asks: something would ask again · ok
    steps: list[StepSeen] = field(default_factory=list)


def _answered(a: ApprovalRequest) -> str:
    if a.status is ApprovalStatus.APPROVED:
        return "allowed"
    if a.status is ApprovalStatus.DENIED:
        return "denied"
    return "timeout"  # expired, or closed because the step ended first: nobody said yes


class CheckReadiness:
    """🧪 사람이 없을 때도 돌까요?: the approvals the recipe's last finished runs asked for, step by step, and whether
    the step would still ask today (its grants and its employee's "항상 허용" as they are now)."""

    def __init__(
        self,
        workflows: WorkflowRepository,
        runs: RunRepository,
        approvals: ApprovalRepository,
        members: MemberDirectory,
        look: Optional[LookAt] = None,
    ) -> None:
        self.look = look
        self.workflows, self.runs, self.approvals, self.members = workflows, runs, approvals, members

    def __call__(self, workflow_id: int) -> ReadinessView:
        wf = self.workflows.get(workflow_id)
        if wf is None:
            raise NotFound("워크플로우를 찾을 수 없어요.")
        ended = (RunStatus.DONE, RunStatus.FAILED)
        # 🙋 다른 후보로 또 하기 skipped the first steps: no proof that they don't ask
        whole = [r for r in self.runs.list_by_workflow(workflow_id, RUNS_LOOKED) if r.again_of is None]
        seen = [r for r in whole if r.status in ended][:RUNS_SEEN]
        if not seen:
            return ReadinessView(0, "unknown")
        asked = self.approvals.list_for_runs([r.id for r in seen if r.id is not None])
        order = topological(wf.nodes, wf.edges) or [n.id for n in wf.nodes]
        steps: list[StepSeen] = []
        for place, node_id in enumerate(order, start=1):
            node = next(n for n in wf.nodes if n.id == node_id)
            mine = [a for a in asked if a.node_id == node_id]
            if not mine:
                continue
            who = self.members.find(node.employee_id) if node.employee_id is not None else None
            bypass = who is not None and who.permission_mode == "bypassPermissions"  # never asks
            own = node.grants if who is not None and who.permission_mode not in NO_STEP_GRANTS else ()
            groups: dict[str, list[ApprovalRequest]] = {}
            for a in mine:
                groups.setdefault(a.rule or a.summary, []).append(a)
            asks = []
            for same in groups.values():
                last = same[-1]
                # as RequestApproval would answer it today for the step's employee: "항상 허용" counts by its exact
                # rule, the step's grants as `covers` reads them
                always = who is not None and (
                    bypass
                    or (last.rule is not None and last.rule in who.allowed_tools)
                    or grants.covers(own, last.rule, last.tool, last.command, self._now(last))
                )
                look = self._if_found(last)
                covered = always or (who is not None and grants.covers(own, last.rule, last.tool, None, look))
                asker = last.employee_id == node.employee_id and who is not None
                can = asker and who is not None and who.permission_mode not in NO_STEP_GRANTS
                offer = None if covered or not can else grant_offer(last.tool, last.rule, last.command, look)
                asks.append(
                    AskSeen(
                        last.plain, last.summary, len(same), _answered(last), covered, offer, covered and not always
                    )
                )
            steps.append(StepSeen(node_id, f"{place}. {who.name if who else '직원 없음'}", asks))
        status = "asks" if any(not a.covered for s in steps for a in s.asks) else "ok"
        return ReadinessView(len(seen), status, steps)

    def _now(self, a: ApprovalRequest) -> grants.Look:
        """What is certain about an old request: a government page is one again, a found page may not be."""
        if a.url is not None:
            return grants.Look(url=a.url)
        return self.look(a) if self.look else grants.NOTHING

    def _if_found(self, a: ApprovalRequest) -> grants.Look:
        """The same, if a search of the next run finds that very page (what the run saw is not kept)."""
        return grants.Look(url=a.url, seen=a.rule is not None) if a.url is not None else self._now(a)
