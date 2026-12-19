"""🐙 GitHub issues an office can import: which repository, which issue, and what we read of it.

GitHub text (titles, bodies) may be written by anyone: data only. See docs/specs/2026-12-19-github-issues.md.
Pure Python: the `gh` CLI lives behind the IssueTracker port.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional

from ...shared.domain import Invalid
from ...shared.prompt_blocks import visible_text

_NAME = r"[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}"  # never starts with "-": it could read as a flag
_REPO = re.compile(rf"^{_NAME}/{_NAME}$")
_REMOTE = (
    # an https remote may carry a token (`https://<token>@github.com/...`): skipped, never kept, logged or shown
    re.compile(rf"^https://(?:[^@/\s]+@)?github\.com/({_NAME})/({_NAME}?)(?:\.git)?/?$"),
    re.compile(rf"^(?:ssh://)?git@github\.com[:/]({_NAME})/({_NAME}?)(?:\.git)?/?$"),
)
MAX_IMPORT = 10  # issues imported in one go
MAX_SEARCH = 100
MAX_LIST = 50  # open issues listed to pick from


MAX_NUMBER = 10**9


def valid_number(n: object) -> bool:
    return isinstance(n, int) and not isinstance(n, bool) and 1 <= n < MAX_NUMBER


def _valid_repo(repo: str) -> bool:
    owner, _, name = repo.partition("/")
    return bool(_REPO.match(repo)) and owner not in (".", "..") and name not in (".", "..")


def repo_of_remote(url: str) -> Optional[str]:
    """`owner/name` of a github.com remote (https or ssh), None for anything else."""
    url = url.strip()
    for pattern in _REMOTE:
        m = pattern.match(url)
        if m:
            name = m.group(2).removesuffix(".git")
            repo = f"{m.group(1)}/{name}".lower()  # GitHub names ignore case: one spelling, one import
            return repo if _valid_repo(repo) else None
    return None


@dataclass(frozen=True)
class GitHubLink:
    """An app issue's GitHub issue: checked when made, so it is safe to hand to `gh -R` and to show as a link."""

    repo: str
    number: int

    def __post_init__(self) -> None:
        if isinstance(self.repo, str):
            object.__setattr__(self, "repo", self.repo.lower())  # GitHub names ignore case
        if not isinstance(self.repo, str) or not _valid_repo(self.repo):
            raise Invalid("GitHub 저장소 이름이 올바르지 않아요.")
        if not valid_number(self.number):
            raise Invalid("GitHub 이슈 번호가 올바르지 않아요.")

    @property
    def url(self) -> str:
        """Made by us from checked parts: never a URL GitHub (or anyone) sent."""
        return f"https://github.com/{self.repo}/issues/{self.number}"

    @property
    def ref(self) -> str:
        return f"{self.repo}#{self.number}"


@dataclass(frozen=True)
class TrackerIssue:
    """One GitHub issue as read (title and body untrusted: shown as text, prompts only as data blocks)."""

    number: int
    title: str
    body: str
    state: str  # "open" | "closed"
    labels: tuple[str, ...] = ()
    author: str = ""
    updated_at: str = ""


_SCOPE = re.compile(r"(repo|org|user|owner):", re.IGNORECASE)  # anywhere in a word: "(repo:x" too


def search_text(q: str) -> str:
    """The owner's search words for `gh issue list --search`: one line, visible characters, short, and never a
    qualifier that would list another repository's issues under this one's name."""
    words = [w for w in visible_text(q).split() if not _SCOPE.search(w)]
    return " ".join(words)[:MAX_SEARCH]


def import_numbers(numbers: list[int]) -> list[int]:
    """The issues the owner picked: distinct, at most MAX_IMPORT."""
    out: list[int] = []
    for n in numbers:
        if not valid_number(n):
            raise Invalid("GitHub 이슈 번호가 올바르지 않아요.")
        if n not in out:
            out.append(n)
    if not out:
        raise Invalid("가져올 이슈를 골라 주세요.")
    if len(out) > MAX_IMPORT:
        raise Invalid(f"한 번에 {MAX_IMPORT}개까지 가져올 수 있어요.")
    return out


MAX_COMMENT = 65_000  # GitHub allows 65,536 characters in a comment


def comment_body(text: str) -> str:
    """What the owner checked in the preview, as it will be posted: visible characters only, not empty, fits."""
    body = visible_text(text).strip()
    if not body:
        raise Invalid("올릴 글을 적어 주세요.")
    if len(body) > MAX_COMMENT:
        raise Invalid(f"GitHub 댓글은 {MAX_COMMENT:,}자까지예요.")
    return body


def comment_url(link: GitHubLink, said: str) -> Optional[str]:
    """The new comment's address as `gh` printed it, kept only if it is a comment on this very issue."""
    url = said.strip().splitlines()[-1].strip() if said.strip() else ""
    m = re.match(rf"^{re.escape(link.url)}#issuecomment-(\d{{1,20}})$", url, re.IGNORECASE)
    return f"{link.url}#issuecomment-{m.group(1)}" if m else None
