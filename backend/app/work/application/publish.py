"""📤 발행 use cases: preview where a finished run would go and what, publish it (the owner pressed 올리기, or 🤖 the
recipe is automatic), the record, the 🤖 suggestion, and turning 🤖 off when a publish fails or a run gets 👎.

The target comes only from saved values: the office folder's GitHub origin and the branch from the blank the owner
filled. The agent's result is only the default PR body. Docs: docs/specs/2026-12-20-publish.md
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import Optional

from ...shared.domain import Conflict, Invalid, NotFound, Unavailable, iso
from ...shared.events import EventBus
from ..domain.events import PublicationAdded, RunChanged, WorkflowSaved
from ..domain.ports import (
    IssueTracker,
    PublicationRepository,
    PullRequests,
    RunRepository,
    TaskRepository,
    WorkflowRepository,
    WorkplaceDirectory,
)
from ..domain.publication import (
    AUTO_AFTER,
    Publication,
    PublishStatus,
    PublishUnsure,
    auto_ready,
    branch_of,
    default_body,
    pr_body,
    pr_title,
)
from ..domain.task import TaskStatus
from ..domain.workflow import Workflow
from ..domain.workflow_run import Rating, RunStatus, WorkflowRun

log = logging.getLogger(__name__)

MAX_LISTED = 20
NOT_DONE = "끝까지 마친 실행만 올릴 수 있어요."
NO_TARGET = "이 레시피는 올릴 곳이 정해져 있지 않아요(발행 직전까지)."
GONE = "레시피가 지워져서 올릴 곳을 알 수 없어요."
NOT_GITHUB = "사무실 폴더가 GitHub 저장소(origin)가 아니에요."
ALREADY = "이 실행은 이미 올렸어요."
BUSY = "지금 올리고 있어요. 끝나면 다시 확인해 주세요."
SAME_BRANCH = "같은 조사로 먼저 한 실행 #{run}이 이 브랜치({branch})를 이미 올렸어요. 그 PR에 섞이지 않게 멈췄어요."
NO_FOLDER = "사무실 폴더를 찾을 수 없어요."
AUTO_FAILED = "자동으로 올리지 못해서 확인 후 올리기로 바꿨어요: {reason}"
THUMBS_DOWN = "👎 못 썼어요가 있어서 확인 후 올리기로 바꿨어요."


@dataclass(frozen=True)
class PublishPreview:
    kind: str
    repo: Optional[str]
    branch: Optional[str]
    title: str
    body: str
    problem: Optional[str]  # why it can't go now (the button is off)
    published: Optional[str]  # the URL if this run already went up


@dataclass(frozen=True)
class PublicationView:
    id: int
    run_id: int
    workflow_id: Optional[int]
    kind: str
    repo: str
    branch: str
    title: str
    status: str
    url: Optional[str]
    reason: str
    auto: bool
    created_at: Optional[str]


@dataclass(frozen=True)
class PublishRecord:
    items: list[PublicationView]
    auto_ready: bool  # 🤖 suggest automatic publishing now
    auto_after: int


def publication_view(p: Publication) -> PublicationView:
    return PublicationView(
        id=p.id or 0,
        run_id=p.run_id,
        workflow_id=p.workflow_id,
        kind=p.kind,
        repo=p.repo,
        branch=p.branch,
        title=p.title,
        status=p.status.value,
        url=p.url,
        reason=p.reason,
        auto=p.auto,
        created_at=iso(p.created_at),
    )


@dataclass(frozen=True)
class _Plan:
    run: WorkflowRun
    workflow: Workflow
    workdir: str
    repo: str
    branch: str


class _Publishing:
    def __init__(  # noqa: PLR0913
        self,
        runs: RunRepository,
        workflows: WorkflowRepository,
        tasks: TaskRepository,
        workplaces: WorkplaceDirectory,
        tracker: IssueTracker,
        prs: PullRequests,
        publications: PublicationRepository,
    ) -> None:
        self.runs, self.workflows, self.tasks, self.workplaces = runs, workflows, tasks, workplaces
        self.tracker, self.prs, self.publications = tracker, prs, publications

    def _run(self, run_id: int) -> WorkflowRun:
        run = self.runs.get(run_id)
        if run is None:
            raise NotFound("워크플로우 실행 기록을 찾을 수 없어요.")
        return run

    def _published(self, run_id: int) -> Optional[Publication]:
        return next((p for p in self.publications.list_by_run(run_id) if p.status is PublishStatus.PUBLISHED), None)

    async def _plan(self, run: WorkflowRun) -> _Plan:
        """Where this run would go, from saved values only; Invalid / Unavailable say why it can't."""
        if run.status is not RunStatus.DONE:
            raise Invalid(NOT_DONE)
        wf = self.workflows.get(run.workflow_id) if run.workflow_id is not None else None
        if wf is None:
            raise Invalid(GONE)
        if wf.publish_to is None or wf.publish_stage == "ready":
            raise Invalid(NO_TARGET)
        place = self.workplaces.find(run.office_id)
        if place is None or not place.workdir_exists:
            raise Invalid(NO_FOLDER)
        branch = branch_of(run.inputs.get(wf.publish_to.branch_blank, ""))
        repo = await self.tracker.repo_of(place.workdir)
        if repo is None:
            raise Invalid(NOT_GITHUB)
        first = run.again_of or run.id or 0  # 🙋 다른 후보로 또 하기 keeps the blanks, so the branch is the same one
        for other in {first, *(r.id or 0 for r in self.runs.list_again(first))} - {run.id}:
            if (up := self._published(other)) is not None and (up.repo, up.branch) == (repo, branch):
                raise Invalid(SAME_BRANCH.format(run=other, branch=branch))
        return _Plan(run, wf, place.workdir, repo, branch)

    def _result(self, run: WorkflowRun) -> str:
        node = run.result_node()  # 🔀 never a step that was not taken
        done = [t for t in self.tasks.list_by_run(run.id or 0) if t.node_id == node and t.status is TaskStatus.DONE]
        return done[-1].result or "" if done else ""

    @staticmethod
    def _title(run: WorkflowRun, wf: Workflow) -> str:
        value = run.inputs.get(wf.publish_to.branch_blank, "") if wf.publish_to else ""
        return f"{run.title}: {value}" if value else run.title


class PreviewPublish(_Publishing):
    """📤 what 올리기 would do for this run: where, the default title and body, and why not if it can't."""

    async def __call__(self, run_id: int) -> PublishPreview:
        run = self._run(run_id)
        done = self._published(run_id)
        wf = self.workflows.get(run.workflow_id) if run.workflow_id is not None else None
        title = self._title(run, wf) if wf else run.title
        body = default_body(self._result(run))
        try:
            plan = await self._plan(run)
        except (Invalid, Unavailable) as e:
            kind = wf.publish_to.kind if wf and wf.publish_to else "github_pr"
            return PublishPreview(kind, None, None, title, body, e.message, done.url if done else None)
        problem = ALREADY if done else None
        try:
            if problem is None and not await self.prs.has_branch(plan.workdir, plan.branch):
                problem = f"올릴 브랜치({plan.branch})가 사무실 폴더에 없어요."
        except Unavailable as e:
            problem = e.message
        kind = wf.publish_to.kind if wf and wf.publish_to else "github_pr"
        return PublishPreview(kind, plan.repo, plan.branch, title, body, problem, done.url if done else None)


class PublishRun(_Publishing):
    """📤 올리기: the owner pressed it on the preview (or 🤖 the recipe is automatic). Every try is recorded."""

    def __init__(self, *args, bus: EventBus, **kwargs) -> None:  # type: ignore[no-untyped-def]
        super().__init__(*args, **kwargs)
        self.bus = bus
        self._busy: set[int] = set()

    async def __call__(self, run_id: int, title: str, body: str, auto: bool = False) -> PublicationView:
        run = self._run(run_id)
        title, body = pr_title(title), pr_body(body)
        if run_id in self._busy:
            raise Conflict(BUSY)
        self._busy.add(run_id)
        try:
            if self._published(run_id) is not None:
                raise Conflict(ALREADY)
            plan = await self._plan(run)
            if auto and plan.workflow.publish_stage != "auto":
                raise Invalid(NO_TARGET)
            target = plan.workflow.publish_to
            assert target is not None
            record = Publication(
                office_id=run.office_id,
                workflow_id=run.workflow_id,
                run_id=run_id,
                kind=target.kind,
                repo=plan.repo,
                branch=plan.branch,
                title=title,
                status=PublishStatus.PUBLISHED,
                auto=auto,
            )
            try:
                record.url = await self.prs.open_pull_request(plan.workdir, plan.repo, plan.branch, title, body)
            except PublishUnsure as e:
                record.status, record.reason = PublishStatus.UNSURE, e.message
            except Unavailable as e:
                record.status, record.reason = PublishStatus.FAILED, e.message
            except Exception:  # an unexpected failure is still a try: recorded, said in Korean
                log.exception("publishing run %s failed unexpectedly", run_id)
                record.status, record.reason = PublishStatus.FAILED, "알 수 없는 오류로 올리지 못했어요."
            saved = self.publications.add(record)
        finally:
            self._busy.discard(run_id)
        await self.bus.publish(PublicationAdded(publication=saved))
        if saved.status is not PublishStatus.PUBLISHED and auto:
            await self._auto_off(plan.workflow.id or 0, AUTO_FAILED.format(reason=saved.reason))
        if saved.status is not PublishStatus.PUBLISHED and not auto:
            raise (PublishUnsure if saved.status is PublishStatus.UNSURE else Unavailable)(saved.reason)
        return publication_view(saved)

    async def _auto_off(self, workflow_id: int, reason: str) -> None:
        await turn_auto_off(self.workflows, self.bus, workflow_id, reason)


async def turn_auto_off(workflows: WorkflowRepository, bus: EventBus, workflow_id: int, reason: str) -> None:
    for _ in range(20):  # the owner may be saving the recipe at the same moment
        wf = workflows.get(workflow_id)
        if wf is None:
            return
        version = wf.version
        if not wf.turn_auto_off(reason):
            return
        if workflows.save(wf, expect=version):
            await bus.publish(WorkflowSaved(workflow=wf))
            return
    log.warning("could not turn automatic publishing off for workflow %s", workflow_id)


class ListPublications:
    """📤 a recipe's publishing record, and whether to suggest 🤖 now."""

    def __init__(self, workflows: WorkflowRepository, runs: RunRepository, publications: PublicationRepository) -> None:
        self.workflows, self.runs, self.publications = workflows, runs, publications

    def __call__(self, workflow_id: int) -> PublishRecord:
        wf = self.workflows.get(workflow_id)
        if wf is None:
            raise NotFound("워크플로우를 찾을 수 없어요.")
        items = self.publications.list_by_workflow(workflow_id, MAX_LISTED)
        return PublishRecord(
            [publication_view(p) for p in items], suggest_auto(wf, self.runs, self.publications), AUTO_AFTER
        )


def suggest_auto(wf: Workflow, runs: RunRepository, publications: PublicationRepository) -> bool:
    if wf.publish_stage != "confirm" or wf.publish_to is None or wf.id is None:
        return False
    recent = runs.list_by_workflow(wf.id, AUTO_AFTER * 3)
    published = {
        p.run_id for p in publications.list_by_workflow(wf.id, AUTO_AFTER * 3) if p.status is PublishStatus.PUBLISHED
    }
    return auto_ready(recent, published)


class TurnAutoPublishing:
    """🤖 on (only when suggested) / off (back to 📤 확인 후 올리기)."""

    def __init__(
        self, workflows: WorkflowRepository, runs: RunRepository, publications: PublicationRepository, bus: EventBus
    ) -> None:
        self.workflows, self.runs, self.publications, self.bus = workflows, runs, publications, bus

    async def __call__(self, workflow_id: int, on: bool):  # type: ignore[no-untyped-def]
        wf = self.workflows.get(workflow_id)
        if wf is None:
            raise NotFound("워크플로우를 찾을 수 없어요.")
        version = wf.version
        if on:
            wf.turn_auto_on(suggest_auto(wf, self.runs, self.publications))
        elif not wf.turn_auto_off(""):
            return wf
        if not self.workflows.save(wf, expect=version):
            raise Conflict("그사이 레시피가 바뀌었어요. 다시 확인해 주세요.")
        await self.bus.publish(WorkflowSaved(workflow=wf))
        return wf


class ReactToRuns:
    """🤖 a finished run of an automatic recipe goes up by itself (once per run, in the background so the run's
    other reactions don't wait for GitHub); a 👎 turns automatic off. Wired to RunChanged in main.py."""

    def __init__(
        self, publish: PublishRun, preview: PreviewPublish, workflows: WorkflowRepository, bus: EventBus
    ) -> None:
        self.publish, self.preview, self.workflows, self.bus = publish, preview, workflows, bus
        self._started: set[int] = set()  # runs this app already tried: a rating announces the run again
        self._jobs: set[asyncio.Task[None]] = set()

    async def __call__(self, event: RunChanged) -> None:
        run = event.run
        if run.workflow_id is None or run.id is None or run.status is not RunStatus.DONE:
            return
        wf = self.workflows.get(run.workflow_id)
        if wf is None or wf.publish_stage != "auto":
            return
        if run.rating is Rating.UNUSED:
            await turn_auto_off(self.workflows, self.bus, wf.id or 0, THUMBS_DOWN)
            return
        if wf.auto_since is None or run.created_at < wf.auto_since:
            return  # started before 🤖 was on (a rating announces old runs again): those wait for 📤 올리기
        if run.again_of is not None:
            return  # 🙋 다른 후보로 또 하기: the same branch as the first one, so the owner decides
        trusted = {n.id for n in wf.nodes if n.auto_pick}
        if any(p.by_app and i not in trusted for i, p in run.picked.items()):
            return  # ⭐ for that run only: 🤖 was earned with the owner picking, so they look at this one
        if run.id in self._started or self.publish.publications.list_by_run(run.id):
            return
        self._started.add(run.id)
        job = asyncio.create_task(self._go(run.id, wf.id or 0))
        self._jobs.add(job)
        job.add_done_callback(self._jobs.discard)

    async def _go(self, run_id: int, workflow_id: int) -> None:
        try:
            look = await self.preview(run_id)
            await self.publish(run_id, look.title, look.body, auto=True)
        except Conflict as e:
            if e.message not in (ALREADY, BUSY):  # the owner pressed 올리기 at the same moment: not a failure
                await turn_auto_off(self.workflows, self.bus, workflow_id, AUTO_FAILED.format(reason=e.message))
        except (Invalid, Unavailable) as e:  # it could not even try: say why and stop being automatic
            await turn_auto_off(self.workflows, self.bus, workflow_id, AUTO_FAILED.format(reason=e.message))
        except Exception:
            log.exception("automatic publish of run %s failed", run_id)
            await turn_auto_off(self.workflows, self.bus, workflow_id, AUTO_FAILED.format(reason="알 수 없는 오류"))

    async def idle(self) -> None:
        """Wait for the automatic publishes under way (tests, shutdown)."""
        while self._jobs:
            await asyncio.gather(*list(self._jobs), return_exceptions=True)
