"""IssueTracker adapter: GitHub issues through the owner's own `gh` CLI login. Reads, and two writes (comment,
close) that only run when the owner pressed the button; a comment body goes on stdin, never in argv.

Never a shell: argv lists only, every value checked before (repository names by GitHubLink rules, numbers as ints,
search words cleaned). GitHub's answers are not trusted: shape checked, sizes capped. `gh`'s own messages are not
shown or logged (they may name accounts or hosts): the owner gets a Korean reason instead.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
from typing import Any, Optional

from ...shared.domain import Unavailable
from ..domain.github import GitHubLink, TrackerIssue, comment_body, comment_url, repo_of_remote, search_text
from ..domain.ports import TrackerStatus

log = logging.getLogger(__name__)

FIELDS = "number,title,body,state,labels,author,updatedAt"
MAX_OUTPUT = 8 * 1024 * 1024  # one answer: 50 issues with long bodies still fit
MAX_TEXT = 70_000  # a GitHub body is at most 65,536 characters
NO_GH = "이 컴퓨터에 GitHub CLI(gh)가 없어요. 설치한 뒤 터미널에서 `gh auth login`을 실행해 주세요."
NO_LOGIN = "GitHub에 로그인되어 있지 않아요. 터미널에서 `gh auth login`을 실행해 주세요."
NO_ACCESS = "이 저장소의 이슈를 볼 수 없어요. 저장소가 있는지, 로그인한 계정에 권한이 있는지 확인해 주세요."
NO_ANSWER = "GitHub에서 답을 받지 못했어요. 잠시 뒤 다시 해 주세요."
# what the gh process gets on top of the owner's environment: never ask anything, never open a pager or a browser
_QUIET = {
    "GH_HOST": "github.com",
    "GH_PROMPT_DISABLED": "1",
    "GH_NO_UPDATE_NOTIFIER": "1",
    "NO_COLOR": "1",
    "GH_PAGER": "cat",
    "PAGER": "cat",
}


class _Failed(Exception):
    def __init__(self, code: int, err: str) -> None:
        self.code, self.err = code, err


MAYBE_WRITTEN = "GitHub이 제때 답하지 않았어요. 이미 반영됐을 수 있으니 GitHub에서 확인한 뒤 필요하면 다시 해 주세요."
NO_WRITE = "이 저장소에 쓸 권한이 없어요. 로그인한 GitHub 계정의 권한을 확인해 주세요."
NO_RATE = "GitHub 요청 한도에 걸렸어요. 잠시 뒤 다시 해 주세요."


def _reason(err: str) -> str:
    low = err.lower()
    if "rate limit" in low:
        return NO_RATE
    if "gh auth login" in low or "not logged" in low or "authentication" in low or "http 401" in low:
        return NO_LOGIN
    if "could not resolve to a repository" in low or "http 404" in low or "http 403" in low:
        return NO_ACCESS
    return NO_ANSWER


def _write_reason(err: str) -> str:
    low = err.lower()
    if (
        "must have" in low
        or "permission" in low
        or "not accessible" in low
        or ("http 403" in low and "rate limit" not in low)
    ):
        return NO_WRITE
    return _reason(err)


def _text(value: Any) -> str:
    return value[:MAX_TEXT] if isinstance(value, str) else ""


def _item(raw: Any) -> Optional[TrackerIssue]:
    """One issue from gh's JSON, or None when its shape is not what we asked for."""
    if not isinstance(raw, dict):
        return None
    number = raw.get("number")
    if isinstance(number, bool) or not isinstance(number, int) or number < 1:
        return None
    labels = raw.get("labels")
    names = (
        tuple(
            _text(lab.get("name"))[:50] for lab in labels if isinstance(lab, dict) and isinstance(lab.get("name"), str)
        )
        if isinstance(labels, list)
        else ()
    )
    author = raw.get("author")
    state = _text(raw.get("state")).lower()
    return TrackerIssue(
        number=number,
        title=_text(raw.get("title")),
        body=_text(raw.get("body")),
        state=state if state in ("open", "closed") else "",
        labels=names[:10],
        author=_text(author.get("login"))[:50] if isinstance(author, dict) else "",
        updated_at=_text(raw.get("updatedAt"))[:40],
    )


class GitHubCliTracker:
    def __init__(
        self, gh_bin: str = "gh", git_bin: str = "git", timeout_s: float = 20.0, write_timeout_s: float = 60.0
    ) -> None:
        self.gh_bin, self.git_bin, self.timeout_s, self.write_timeout_s = gh_bin, git_bin, timeout_s, write_timeout_s

    async def _run(
        self,
        binary: str,
        *args: str,
        stdin: Optional[str] = None,
        wait_s: Optional[float] = None,
        late: str = NO_ANSWER,
    ) -> str:
        """Run once, return stdout; _Failed on a non-zero exit, Unavailable when it can't run or takes too long."""
        path = shutil.which(binary)
        if path is None:
            raise Unavailable(NO_GH if binary == self.gh_bin else "이 컴퓨터에서 git을 찾지 못했어요.")
        proc = await asyncio.create_subprocess_exec(
            path,
            *args,
            stdin=asyncio.subprocess.DEVNULL if stdin is None else asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env={**os.environ, **_QUIET},
        )
        try:
            data = None if stdin is None else stdin.encode()
            out, err = await asyncio.wait_for(proc.communicate(data), wait_s or self.timeout_s)
        except TimeoutError:
            raise Unavailable(late) from None
        finally:
            if proc.returncode is None:  # timed out or cancelled: no orphan gh
                proc.kill()
                await proc.wait()
        if len(out) > MAX_OUTPUT:
            raise Unavailable(NO_ANSWER)
        if proc.returncode != 0:
            raise _Failed(proc.returncode or 1, err.decode(errors="replace")[:2000])
        return out.decode(errors="replace")

    async def repo_of(self, workdir: str) -> Optional[str]:
        try:
            url = await self._run(self.git_bin, "-C", workdir, "remote", "get-url", "origin")
        except _Failed:
            return None  # not a git folder, or no origin
        return repo_of_remote(url)

    async def status(self) -> TrackerStatus:
        try:
            await self._run(self.gh_bin, "auth", "status", "--hostname", "github.com")
        except Unavailable as e:
            return TrackerStatus(False, e.message)
        except _Failed:
            return TrackerStatus(False, NO_LOGIN)
        return TrackerStatus(True)

    async def _gh_json(self, *args: str) -> Any:
        try:
            out = await self._run(self.gh_bin, *args)
        except _Failed as e:
            log.info("gh %s failed with exit code %s", args[:2], e.code)  # not its message: may name accounts
            raise Unavailable(_reason(e.err)) from None
        try:
            return json.loads(out)
        except (json.JSONDecodeError, RecursionError):
            raise Unavailable(NO_ANSWER) from None

    async def list_open(self, repo: str, search: str, limit: int) -> list[TrackerIssue]:
        GitHubLink(repo, 1)  # the repository name is checked again right before it reaches argv
        args = ["issue", "list", "-R", repo, "--state", "open", "--limit", str(max(1, min(limit, 100)))]
        words = search_text(search)
        if words:
            args += ["--search", words]
        raw = await self._gh_json(*args, "--json", FIELDS)
        items = [_item(r) for r in raw] if isinstance(raw, list) else []
        return [i for i in items if i is not None]

    async def get(self, repo: str, number: int) -> Optional[TrackerIssue]:
        link = GitHubLink(repo, number)
        try:
            out = await self._run(self.gh_bin, "issue", "view", str(link.number), "-R", link.repo, "--json", FIELDS)
        except _Failed as e:
            low = e.err.lower()
            if "could not resolve to an issue" in low or "is a pull request" in low:
                return None  # no such issue here (a pull request's number is not an issue to import)
            raise Unavailable(_reason(e.err)) from None
        try:
            item = _item(json.loads(out))
        except (json.JSONDecodeError, RecursionError):
            raise Unavailable(NO_ANSWER) from None
        return item if item is not None and item.number == link.number else None

    async def _write(self, *args: str, stdin: Optional[str] = None) -> str:
        try:
            # a write that answers late may still have happened: longer wait, and say so if it runs out
            return await self._run(self.gh_bin, *args, stdin=stdin, wait_s=self.write_timeout_s, late=MAYBE_WRITTEN)
        except _Failed as e:
            log.info("gh %s failed with exit code %s", args[:2], e.code)
            raise Unavailable(_write_reason(e.err)) from None

    async def comment(self, repo: str, number: int, body: str) -> Optional[str]:
        link = GitHubLink(repo, number)
        text = comment_body(body)  # checked again right before it leaves
        out = await self._write("issue", "comment", str(link.number), "-R", link.repo, "--body-file", "-", stdin=text)
        return comment_url(link, out)

    async def close(self, repo: str, number: int) -> None:
        link = GitHubLink(repo, number)
        await self._write("issue", "close", str(link.number), "-R", link.repo, "--reason", "completed")
