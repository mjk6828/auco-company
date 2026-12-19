"""IssueTracker adapter: GitHub issues through the owner's own `gh` CLI login. Reads, and two writes (comment,
close) that only run when the owner pressed the button; a comment body goes on stdin, never in argv.

Never a shell: argv lists only, every value checked before (repository names by GitHubLink rules, numbers as ints,
search words cleaned). GitHub's answers are not trusted: shape checked, sizes capped. `gh`'s own messages are not
shown or logged (they may name accounts or hosts): the owner gets a Korean reason instead.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import re
import shutil
import signal
from typing import Any, Optional

from ...shared.domain import Unavailable
from ..domain.github import GitHubLink, TrackerIssue, comment_body, comment_url, repo_of_remote, search_text
from ..domain.ports import TrackerStatus
from ..domain.publication import BRANCH_PREFIX, PublishUnsure, pr_body, pr_title, pr_url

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
    "GIT_TERMINAL_PROMPT": "0",  # 📤 a push never stops to ask for a password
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
        late_error: type[Unavailable] = Unavailable,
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
            start_new_session=True,  # no terminal to prompt on (ssh asks /dev/tty), and its helpers die with it
        )
        try:
            data = None if stdin is None else stdin.encode()
            out, err = await asyncio.wait_for(proc.communicate(data), wait_s or self.timeout_s)
        except TimeoutError:
            raise late_error(late) from None
        finally:
            if proc.returncode is None:  # timed out or cancelled: no orphan gh, git or its ssh
                with contextlib.suppress(ProcessLookupError, PermissionError):
                    os.killpg(proc.pid, signal.SIGKILL)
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

    # ---------- 📤 pull requests ----------

    async def has_branch(self, workdir: str, branch: str) -> bool:
        _check_branch(branch)
        try:
            await self._run(self.git_bin, "-C", workdir, "rev-parse", "--verify", "--quiet", f"refs/heads/{branch}")
        except _Failed:
            return False
        return True

    async def default_branch(self, repo: str) -> str:
        GitHubLink(repo, 1)
        raw = await self._gh_json("repo", "view", repo, "--json", "defaultBranchRef")
        ref = raw.get("defaultBranchRef") if isinstance(raw, dict) else None
        name = ref.get("name") if isinstance(ref, dict) else None  # null for an empty repository
        if not isinstance(name, str) or not _BASE.fullmatch(name):
            raise Unavailable(NO_ANSWER)
        return name

    async def open_pull_request(self, workdir: str, repo: str, branch: str, title: str, body: str) -> str:
        GitHubLink(repo, 1)  # checked again right before they reach argv
        _check_branch(branch)
        data = {"title": pr_title(title), "body": pr_body(body), "head": branch}
        if not await self.has_branch(workdir, branch):
            raise Unavailable(NO_BRANCH)
        if not await self._pushes_where_it_reads(workdir):  # repo came from origin's address: push goes there too
            raise Unavailable("사무실 폴더의 push 주소가 origin 주소와 달라서 올리지 않았어요.")
        data["base"] = await self.default_branch(repo)
        ref = f"refs/heads/{branch}"
        try:  # never forced: a branch that moved on GitHub is not overwritten; the folder's git hooks don't run
            await self._run(
                self.git_bin,
                "-C",
                workdir,
                "-c",
                "core.hooksPath=/dev/null",
                "push",
                "--porcelain",
                "--no-verify",
                "origin",
                f"{ref}:{ref}",
                wait_s=self.write_timeout_s,
                late=PUSH_LATE,
            )
        except _Failed as e:
            log.info("git push failed with exit code %s", e.code)  # not its message: may name accounts or hosts
            raise Unavailable(_push_reason(e.err)) from None
        try:
            out = await self._run(
                self.gh_bin,
                "api",
                f"repos/{repo}/pulls",
                "--method",
                "POST",
                "--input",
                "-",
                stdin=json.dumps(data, ensure_ascii=False),
                wait_s=self.write_timeout_s,
                late=MAYBE_WRITTEN,
                late_error=PublishUnsure,
            )
        except _Failed as e:
            log.info("gh api pulls failed with exit code %s", e.code)
            if "already exists" in e.err.lower() and (found := await self._open_pr_of(repo, branch)):
                return found  # it went up on an earlier try whose answer came too late: that is this run's PR
            raise Unavailable(_pr_reason(e.err)) from None
        try:
            said = json.loads(out).get("html_url", "")
        except (json.JSONDecodeError, RecursionError, AttributeError):
            said = ""
        url = pr_url(repo, said if isinstance(said, str) else "")
        if url is None:
            raise PublishUnsure("PR을 만든 것 같지만 주소를 읽지 못했어요. GitHub에서 확인해 주세요.")
        return url

    async def _pushes_where_it_reads(self, workdir: str) -> bool:
        """No separate push address (`pushurl`, `pushInsteadOf`): the push goes where the PR's repo was read."""
        try:
            fetch = await self._run(self.git_bin, "-C", workdir, "remote", "get-url", "origin")
            push = await self._run(self.git_bin, "-C", workdir, "remote", "get-url", "--push", "origin")
        except _Failed:
            return False
        return fetch.strip() == push.strip()

    async def _open_pr_of(self, repo: str, branch: str) -> Optional[str]:
        owner = repo.split("/", 1)[0]
        try:
            raw = await self._gh_json("api", f"repos/{repo}/pulls?state=open&head={owner}:{branch}")
        except Unavailable:
            return None
        first = raw[0] if isinstance(raw, list) and raw and isinstance(raw[0], dict) else {}
        said = first.get("html_url")
        return pr_url(repo, said) if isinstance(said, str) else None


NO_BRANCH = "올릴 브랜치가 사무실 폴더에 없어요. 실행이 브랜치를 만들었는지 확인해 주세요."
PUSH_LATE = "브랜치를 올리는 데 너무 오래 걸렸어요. 잠시 뒤 다시 해 주세요."
_BASE = re.compile(r"[A-Za-z0-9._/-]{1,100}")
_OUR_BRANCH = re.compile(re.escape(BRANCH_PREFIX) + r"[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?")


def _check_branch(branch: str) -> None:
    if not _OUR_BRANCH.fullmatch(branch):
        raise Unavailable("올릴 수 있는 브랜치는 auco/로 시작하는 것뿐이에요.")


def _push_reason(err: str) -> str:
    low = err.lower()
    if "rejected" in low or "non-fast-forward" in low or "fetch first" in low:
        return "GitHub의 같은 브랜치가 앞서 있어서 올리지 못했어요. 강제로 덮어쓰지는 않아요."
    if "permission" in low or "denied" in low or "authentication" in low or "could not read" in low or "403" in low:
        return "이 저장소에 브랜치를 올릴 권한이 없어요. git 로그인과 저장소 권한을 확인해 주세요."
    return "브랜치를 GitHub에 올리지 못했어요. 인터넷과 저장소 설정을 확인해 주세요."


def _pr_reason(err: str) -> str:
    low = err.lower()
    if "already exists" in low:
        return "이 브랜치의 PR이 이미 있어요. GitHub에서 확인해 주세요."
    if "no commits between" in low:
        return "기본 브랜치와 다른 커밋이 없어서 PR을 만들 수 없어요."
    return _write_reason(err)
