"""🐙 GitHub issue use cases: see what an office's repository has open, import picked issues, refresh one, and
the two writes the owner presses each time: post the lead's report as a comment, close the issue.
 The repository is always the office folder's `origin` (or, for refresh,
the link saved at import), never a name from the request. See docs/specs/2026-12-19-github-issues.md.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from ...shared.domain import Conflict, DomainError, NotFound, Unavailable
from ...shared.events import EventBus
from ..domain.events import IssueChanged
from ..domain.github import MAX_LIST, GitHubLink, comment_body, import_numbers
from ..domain.issue import Issue
from ..domain.ports import IssueRepository, IssueTracker, WorkplaceDirectory
from .issues import IssueView, _load, issue_view

NO_REPO = "이 사무실 폴더는 GitHub 저장소가 아니에요. 폴더의 git `origin`이 github.com 주소여야 해요."
NO_FOLDER = "사무실 작업 폴더가 없어요."
MAX_PREVIEW = 1000  # body shown in the pick list (the import reads the issue again in full)


@dataclass(frozen=True)
class GitHubStatusView:
    repo: Optional[str]
    ok: bool
    reason: str  # Korean, empty when ok


@dataclass(frozen=True)
class GitHubItemView:
    number: int
    title: str
    body: str
    labels: list[str]
    author: str
    updated_at: str
    url: str
    imported_issue_id: Optional[int]  # the board issue already made from it, if any


@dataclass(frozen=True)
class SkippedView:
    number: int
    reason: str


@dataclass(frozen=True)
class ImportView:
    created: list[IssueView]
    skipped: list[SkippedView]


class _Repo:
    def __init__(self, workplaces: WorkplaceDirectory, tracker: IssueTracker) -> None:
        self.workplaces, self.tracker = workplaces, tracker

    async def find(self, office_id: int) -> Optional[str]:
        place = self.workplaces.find(office_id)
        if place is None:
            raise NotFound("사무실을 찾을 수 없어요.")
        if not place.workdir_exists:
            raise Conflict(NO_FOLDER)
        return await self.tracker.repo_of(place.workdir)

    async def need(self, office_id: int) -> str:
        repo = await self.find(office_id)
        if repo is None:
            raise Conflict(NO_REPO)
        return repo


class GetGitHubStatus:
    """Can this office import GitHub issues? Which repository, and if not, why."""

    def __init__(self, workplaces: WorkplaceDirectory, tracker: IssueTracker) -> None:
        self.repo, self.tracker = _Repo(workplaces, tracker), tracker

    async def __call__(self, office_id: int) -> GitHubStatusView:
        try:
            repo = await self.repo.find(office_id)
        except (Conflict, Unavailable) as e:  # no folder, no git: say why, that is what this asks
            return GitHubStatusView(None, False, e.message)
        if repo is None:
            return GitHubStatusView(None, False, NO_REPO)
        status = await self.tracker.status()
        return GitHubStatusView(repo, status.ok, status.reason)


class ListGitHubIssues:
    """The repository's open issues to pick from (nothing is saved)."""

    def __init__(self, issues: IssueRepository, workplaces: WorkplaceDirectory, tracker: IssueTracker) -> None:
        self.issues, self.repo, self.tracker = issues, _Repo(workplaces, tracker), tracker

    async def __call__(self, office_id: int, search: str = "") -> list[GitHubItemView]:
        repo = await self.repo.need(office_id)
        items = await self.tracker.list_open(repo, search, MAX_LIST)
        done = self.issues.github_numbers(office_id, repo)
        return [
            GitHubItemView(
                number=i.number,
                title=i.title,
                body=i.body[:MAX_PREVIEW],
                labels=list(i.labels),
                author=i.author,
                updated_at=i.updated_at,
                url=GitHubLink(repo, i.number).url,
                imported_issue_id=done.get(i.number),
            )
            for i in items
        ]


class ImportGitHubIssues:
    """🐙 가져오기: each picked issue is read again from GitHub (not taken from the request) and becomes an open
    board issue. Already imported, missing or unreadable ones are skipped with a reason; nothing starts working."""

    def __init__(
        self, issues: IssueRepository, workplaces: WorkplaceDirectory, tracker: IssueTracker, bus: EventBus
    ) -> None:
        self.issues, self.repo, self.tracker, self.bus = issues, _Repo(workplaces, tracker), tracker, bus
        self.workplaces = workplaces

    async def __call__(self, office_id: int, numbers: list[int]) -> ImportView:
        picked = import_numbers(numbers)
        repo = await self.repo.need(office_id)
        created: list[Issue] = []
        skipped: list[SkippedView] = []
        for number in picked:
            if number in self.issues.github_numbers(office_id, repo):
                skipped.append(SkippedView(number, "이미 가져왔어요."))
                continue
            try:  # one number's trouble never loses what was already made (or its board update)
                item = await self.tracker.get(repo, number)
            except DomainError as e:
                skipped.append(SkippedView(number, e.message))
                continue
            if item is None:
                skipped.append(SkippedView(number, "GitHub에 그런 이슈가 없어요."))
                continue
            if item.state != "open":
                closed = item.state == "closed"
                skipped.append(
                    SkippedView(number, "GitHub에서 닫힌 이슈예요." if closed else "GitHub 상태를 알 수 없어요.")
                )
                continue
            if self.workplaces.find(office_id) is None:  # the office was closed while GitHub answered
                break
            try:
                created.append(self.issues.add(Issue.import_github(office_id, GitHubLink(repo, number), item)))
            except Conflict as e:  # imported by another request meanwhile
                skipped.append(SkippedView(number, e.message))
        for issue in created:
            await self.bus.publish(IssueChanged(issue=issue))
        return ImportView([issue_view(i) for i in created], skipped)


class RefreshGitHubIssue:
    """🔄 다시 가져오기: read the linked GitHub issue again (words change only while the issue is still open)."""

    def __init__(self, issues: IssueRepository, tracker: IssueTracker, bus: EventBus) -> None:
        self.issues, self.tracker, self.bus = issues, tracker, bus

    async def __call__(self, issue_id: int) -> IssueView:
        issue = _load(self.issues, issue_id)
        if issue.github is None:
            raise Conflict("GitHub에서 가져온 이슈가 아니에요.")
        item = await self.tracker.get(issue.github.repo, issue.github.number)
        if item is None:
            raise Conflict("GitHub에서 이 이슈를 찾을 수 없어요. 지워졌거나 옮겨졌을 수 있어요.")
        issue = _load(self.issues, issue_id)  # read again after the await: the meeting may have started meanwhile
        status = issue.status
        issue.refresh_from_github(item)
        if not self.issues.save(issue, expect=status):
            raise Conflict("그사이 이슈가 바뀌었어요. 다시 해 주세요.")
        await self.bus.publish(IssueChanged(issue=issue))
        return issue_view(issue)


class OneWrite:
    """One GitHub write per issue at a time: a second press while the first is on its way gets a 409, not a
    second public comment."""

    def __init__(self) -> None:
        self.busy: set[int] = set()

    def take(self, issue_id: int) -> None:
        if issue_id in self.busy:
            raise Conflict("GitHub에 보내는 중이에요. 잠시 기다려 주세요.")
        self.busy.add(issue_id)

    def done(self, issue_id: int) -> None:
        self.busy.discard(issue_id)


class PostGitHubReport:
    """🐙 GitHub에 보고 올리기: the text the owner checked (and maybe edited) in the preview becomes a comment on the
    linked issue. Where it goes is the saved link only; the request brings the words, never the place."""

    def __init__(self, issues: IssueRepository, tracker: IssueTracker, bus: EventBus, writes: OneWrite) -> None:
        self.issues, self.tracker, self.bus, self.writes = issues, tracker, bus, writes

    async def __call__(self, issue_id: int, body: str) -> IssueView:
        issue = _load(self.issues, issue_id)
        link = issue.ensure_can_post_report()
        text = comment_body(body)
        self.writes.take(issue_id)
        try:
            url = await self.tracker.comment(link.repo, link.number, text)
        finally:
            self.writes.done(issue_id)
        issue = _load(self.issues, issue_id)  # read again after the await (the owner may have finished it)
        issue.report_posted(url)
        self.issues.save(issue)
        await self.bus.publish(IssueChanged(issue=issue))
        return issue_view(issue)


class CloseGitHubIssue:
    """🐙 GitHub 이슈 닫기: after ✅ 완료 (or 닫기) here, when the owner ticks it or presses 다시 닫기."""

    def __init__(self, issues: IssueRepository, tracker: IssueTracker, bus: EventBus, writes: OneWrite) -> None:
        self.issues, self.tracker, self.bus, self.writes = issues, tracker, bus, writes

    async def __call__(self, issue_id: int) -> IssueView:
        issue = _load(self.issues, issue_id)
        link = issue.ensure_can_close_on_github()
        self.writes.take(issue_id)
        try:
            await self.tracker.close(link.repo, link.number)
        finally:
            self.writes.done(issue_id)
        issue = _load(self.issues, issue_id)
        issue.closed_on_github()
        self.issues.save(issue)
        await self.bus.publish(IssueChanged(issue=issue))
        return issue_view(issue)
