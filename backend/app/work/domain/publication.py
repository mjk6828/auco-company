"""📤 발행: a finished run's result put somewhere by the app — for now a GitHub pull request of the run's branch.

Where it goes is decided only by saved values (the office folder's origin, the branch from a blank the owner filled),
never by an agent; what goes is the owner's previewed text (or, 🤖 auto, the default the owner chose to trust).
Docs: docs/specs/2026-12-20-publish.md
Pure Python.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum
from typing import Optional

from ...shared.domain import Invalid, Unavailable, utcnow
from ...shared.prompt_blocks import visible_text
from .workflow_run import Rating, RunStatus, WorkflowRun

BRANCH_PREFIX = "auco/"
MAX_TITLE = 200
MAX_BODY = 65_000  # GitHub allows 65,536 characters
AUTO_AFTER = 5  # 🤖 suggested after this many finished runs in a row were 👍 and published
_BRANCH_NAME = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?")


class PublishStatus(str, Enum):
    PUBLISHED = "published"
    FAILED = "failed"
    UNSURE = "unsure"  # no answer in time: it may have gone up


class PublishUnsure(Unavailable):
    """The write took too long: it may have happened."""


def branch_of(value: str) -> str:
    """The branch for a run: `auco/<value>`, the value as the owner filled the blank."""
    name = value.strip()
    if not _BRANCH_NAME.fullmatch(name) or "--" in name:
        raise Invalid("브랜치 이름 칸은 영문 소문자·숫자·-로 된 1~30자여야 올릴 수 있어요.")
    return BRANCH_PREFIX + name


def pr_title(text: str) -> str:
    title = " ".join(visible_text(text).split())
    if not title:
        raise Invalid("PR 제목을 적어 주세요.")
    if len(title) > MAX_TITLE:
        raise Invalid(f"PR 제목은 {MAX_TITLE}자까지예요.")
    return title


def pr_body(text: str) -> str:
    body = visible_text(text).strip()
    if len(body) > MAX_BODY:
        raise Invalid(f"PR 본문은 {MAX_BODY:,}자까지예요.")
    return body


def default_body(result: str) -> str:
    """The 결과물's text as the PR body (an agent's words: the owner sees it in the preview first)."""
    body = visible_text(result).strip()
    return body if len(body) <= MAX_BODY else body[: MAX_BODY - 1] + "…"


def pr_url(repo: str, said: str) -> Optional[str]:
    """The new pull request's address, kept only if it is a pull request of this very repository."""
    m = re.fullmatch(rf"https://github\.com/{re.escape(repo)}/pull/(\d{{1,10}})", said.strip(), re.IGNORECASE)
    return f"https://github.com/{repo}/pull/{m.group(1)}" if m else None


@dataclass
class Publication:
    """One try at publishing one run (a record: never changed after it is saved)."""

    office_id: int
    workflow_id: Optional[int]
    run_id: int
    kind: str
    repo: str
    branch: str
    title: str
    status: PublishStatus
    url: Optional[str] = None
    reason: str = ""  # Korean, why it failed / why unsure
    auto: bool = False
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)


def auto_ready(runs: Sequence[WorkflowRun], published: set[int]) -> bool:
    """🤖 suggest automatic publishing: the latest finished runs (newest first) were all 👍 and all published."""
    done = [r for r in runs if r.status is RunStatus.DONE][:AUTO_AFTER]
    return len(done) == AUTO_AFTER and all(r.rating is Rating.USED and r.id in published for r in done)
