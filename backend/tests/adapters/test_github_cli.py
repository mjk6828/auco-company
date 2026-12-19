"""🐙 GitHubCliTracker against a fake `gh` (tests/fake_gh.py) and a real local git: never the real GitHub."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from app.shared.domain import Invalid, Unavailable
from app.work.infrastructure.github_cli import (
    MAYBE_WRITTEN,
    NO_ACCESS,
    NO_ANSWER,
    NO_GH,
    NO_LOGIN,
    NO_RATE,
    NO_WRITE,
    GitHubCliTracker,
)

FAKE = Path(__file__).resolve().parent.parent / "fake_gh.py"


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
def gh(tmp_path: Path) -> GitHubCliTracker:
    exe = tmp_path / "bin" / "gh"
    exe.parent.mkdir()
    exe.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{FAKE}" "$@"\n')
    exe.chmod(0o755)
    return GitHubCliTracker(gh_bin=str(exe), timeout_s=3)


@pytest.fixture
def record(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    path = tmp_path / "record.jsonl"
    monkeypatch.setenv("FAKE_GH_RECORD", str(path))
    return path


def calls(record: Path) -> list[dict]:
    return [json.loads(line) for line in record.read_text().splitlines()]


def scenario(monkeypatch: pytest.MonkeyPatch, name: str) -> None:
    monkeypatch.setenv("FAKE_GH_SCENARIO", name)


@pytest.mark.anyio
async def test_lists_open_issues_with_checked_args(gh, record):
    items = await gh.list_open("o/r", "  로그인\n버그 ", 50)
    assert [(i.number, i.title, i.state, i.labels, i.author) for i in items] == [
        (3, "로그인 버그", "open", ("bug",), "kim"),
        (5, "<b>결제</b>", "open", (), "lee"),  # kept as text: the screen draws it as text
    ]
    (call,) = calls(record)
    assert call["argv"][:8] == ["issue", "list", "-R", "o/r", "--state", "open", "--limit", "50"]
    assert call["argv"][8:10] == ["--search", "로그인 버그"]  # one argv item, cleaned
    assert call["stdin"] == "" and call["env"]["GH_PROMPT_DISABLED"] == "1"
    assert call["env"]["GH_HOST"] == "github.com"  # never an Enterprise host from the owner's env


@pytest.mark.anyio
async def test_no_search_words_means_no_search_flag(gh, record):
    await gh.list_open("o/r", "", 500)
    (call,) = calls(record)
    assert "--search" not in call["argv"] and call["argv"][7] == "100"


@pytest.mark.anyio
async def test_a_bad_repository_name_never_reaches_gh(gh, record):
    for repo in ("o/r --web", "-R/x", "o"):
        with pytest.raises(Invalid):
            await gh.list_open(repo, "", 10)
    assert not record.exists()


@pytest.mark.anyio
async def test_gets_one_issue(gh, record):
    item = await gh.get("o/r", 3)
    assert item is not None and (item.number, item.title, item.body) == (3, "로그인 버그", "재현 방법")
    assert calls(record)[0]["argv"][:5] == ["issue", "view", "3", "-R", "o/r"]
    assert await gh.get("o/r", 4) is None


@pytest.mark.anyio
@pytest.mark.parametrize("name", ["no_issue", "pull_request"])
async def test_missing_issues_and_pull_requests_are_none(gh, monkeypatch, name):
    scenario(monkeypatch, name)
    assert await gh.get("o/r", 3) is None


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("name", "message"),
    [
        ("no_login", NO_LOGIN),
        ("no_repo", NO_ACCESS),
        ("crash", NO_ANSWER),
        ("rate_limit", NO_RATE),
        ("junk", NO_ANSWER),
    ],
)
async def test_failures_become_korean_reasons(gh, monkeypatch, name, message):
    scenario(monkeypatch, name)
    with pytest.raises(Unavailable) as e:
        await gh.list_open("o/r", "", 10)
    assert e.value.message == message


@pytest.mark.anyio
async def test_unexpected_shapes_are_skipped_and_long_bodies_capped(gh, monkeypatch):
    scenario(monkeypatch, "weird")
    items = await gh.list_open("o/r", "", 10)
    assert [i.number for i in items] == [9, 3, 5]
    assert (items[0].title, items[0].labels, items[0].author, items[0].state) == ("", (), "", "")
    scenario(monkeypatch, "huge")
    (item,) = await gh.list_open("o/r", "", 10)
    assert len(item.body) == 70_000


@pytest.mark.anyio
async def test_a_slow_gh_is_stopped(gh, monkeypatch):
    scenario(monkeypatch, "slow")
    gh.timeout_s = 0.5
    with pytest.raises(Unavailable) as e:
        await gh.list_open("o/r", "", 10)
    assert e.value.message == NO_ANSWER


@pytest.mark.anyio
async def test_status_says_why_it_cannot_read(gh, monkeypatch, tmp_path):
    assert (await gh.status()).ok
    scenario(monkeypatch, "no_login")
    assert await gh.status() == type(await gh.status())(False, NO_LOGIN)
    missing = GitHubCliTracker(gh_bin=str(tmp_path / "nope"))
    assert (await missing.status()).reason == NO_GH


def git(*args: str) -> None:
    """Set up a test folder with the real git (blocking: called between awaits, never inside the adapter)."""
    subprocess.run(["git", *args], check=True)  # noqa: S603, S607


@pytest.mark.anyio
async def test_repo_of_reads_origin_with_real_git(gh, tmp_path):
    folder = tmp_path / "work"
    folder.mkdir()
    assert await gh.repo_of(str(folder)) is None  # not a git folder
    git("init", "-q", str(folder))
    assert await gh.repo_of(str(folder)) is None  # no origin
    git("-C", str(folder), "remote", "add", "origin", "git@github.com:o/r.git")
    assert await gh.repo_of(str(folder)) == "o/r"
    git("-C", str(folder), "remote", "set-url", "origin", "https://gitlab.com/o/r")
    assert await gh.repo_of(str(folder)) is None


@pytest.mark.anyio
async def test_a_comment_goes_on_stdin_and_its_url_is_checked(gh, record):
    body = "[완료] 로그인 버그 — 고쳤어요\n$(rm -rf ~) `echo` --web"
    url = await gh.comment("o/r", 3, body)
    assert url == "https://github.com/o/r/issues/3#issuecomment-123456"
    (call,) = calls(record)
    assert call["argv"] == ["issue", "comment", "3", "-R", "o/r", "--body-file", "-"]
    assert call["stdin"] == body  # the words never reach argv
    assert all(body not in a for a in call["argv"])


@pytest.mark.anyio
async def test_an_odd_comment_url_is_not_kept(gh, monkeypatch):
    scenario(monkeypatch, "odd_url")
    assert await gh.comment("o/r", 3, "보고") is None


@pytest.mark.anyio
async def test_an_empty_comment_never_reaches_gh(gh, record):
    for bad in ("", "  \n", "\u200b"):
        with pytest.raises(Invalid):
            await gh.comment("o/r", 3, bad)
    assert not record.exists()


@pytest.mark.anyio
async def test_close_marks_it_completed(gh, record):
    await gh.close("o/r", 3)
    assert calls(record)[0]["argv"] == ["issue", "close", "3", "-R", "o/r", "--reason", "completed"]


@pytest.mark.anyio
async def test_no_write_access_is_said_plainly(gh, monkeypatch):
    scenario(monkeypatch, "no_write")
    for call in (gh.comment("o/r", 3, "보고"), gh.close("o/r", 3)):
        with pytest.raises(Unavailable) as e:
            await call
        assert e.value.message == NO_WRITE
    scenario(monkeypatch, "rate_limit")
    with pytest.raises(Unavailable) as e:
        await gh.close("o/r", 3)
    assert e.value.message == NO_RATE


@pytest.mark.anyio
async def test_a_late_write_says_it_may_have_happened(gh, monkeypatch):
    scenario(monkeypatch, "slow")
    gh.write_timeout_s = 0.5
    with pytest.raises(Unavailable) as e:
        await gh.comment("o/r", 3, "보고")
    assert e.value.message == MAYBE_WRITTEN


# ---------- 📤 pull requests ----------


def folder_with_branch(tmp_path: Path, branch: str = "auco/fix-login") -> tuple[Path, Path]:
    """A work folder whose origin is a local bare repository (pushes never leave the machine)."""
    bare, work = tmp_path / "origin.git", tmp_path / "work"
    git("init", "-q", "--bare", str(bare))
    git("init", "-q", "-b", "main", str(work))
    w = ("-C", str(work), "-c", "user.name=t", "-c", "user.email=t@t")
    git(*w, "commit", "-q", "--allow-empty", "-m", "first")
    git(*w, "checkout", "-q", "-b", branch)
    git(*w, "commit", "-q", "--allow-empty", "-m", "fix")
    git("-C", str(work), "remote", "add", "origin", str(bare))
    return work, bare


@pytest.mark.anyio
async def test_a_pull_request_pushes_the_branch_and_sends_its_words_on_stdin(gh, record, tmp_path):
    work, bare = folder_with_branch(tmp_path)
    assert await gh.has_branch(str(work), "auco/fix-login")
    assert not await gh.has_branch(str(work), "auco/nope")
    body = "고쳤어요\n$(rm -rf ~) --web"
    url = await gh.open_pull_request(str(work), "o/r", "auco/fix-login", "로그인 고침", body)
    assert url == "https://github.com/o/r/pull/7"
    git("-C", str(bare), "rev-parse", "-q", "--verify", "refs/heads/auco/fix-login")  # it is on "GitHub" now
    view, pr = calls(record)
    assert view["argv"][:3] == ["repo", "view", "o/r"]
    assert pr["argv"] == ["api", "repos/o/r/pulls", "--method", "POST", "--input", "-"]
    assert json.loads(pr["stdin"]) == {"title": "로그인 고침", "body": body, "head": "auco/fix-login", "base": "main"}
    assert all(body not in a for a in pr["argv"])


@pytest.mark.anyio
async def test_only_our_branches_go_up_and_never_by_force(gh, record, tmp_path):
    work, bare = folder_with_branch(tmp_path)
    for bad in ("main", "auco/../main", "auco/X", "--force", "auco/a b"):
        with pytest.raises(Unavailable):
            await gh.open_pull_request(str(work), "o/r", bad, "t", "b")
    with pytest.raises(Invalid):
        await gh.open_pull_request(str(work), "o/r", "auco/fix-login", " ", "b")
    with pytest.raises(Unavailable):
        await gh.open_pull_request(str(work), "o/r", "auco/missing", "t", "b")
    assert not record.exists()  # none of these reached gh

    # GitHub's branch moved on: the push is rejected, not forced
    await gh.open_pull_request(str(work), "o/r", "auco/fix-login", "t", "b")
    w = ("-C", str(work), "-c", "user.name=t", "-c", "user.email=t@t")
    git(*w, "reset", "-q", "--hard", "main")
    git(*w, "commit", "-q", "--allow-empty", "-m", "other")
    with pytest.raises(Unavailable) as e:
        await gh.open_pull_request(str(work), "o/r", "auco/fix-login", "t", "b")
    assert "강제로 덮어쓰지는 않아요" in e.value.message


@pytest.mark.anyio
async def test_pull_request_failures_are_said_plainly(gh, monkeypatch, tmp_path):
    from app.work.domain.publication import PublishUnsure

    work, _ = folder_with_branch(tmp_path)
    scenario(monkeypatch, "pr_exists")
    with pytest.raises(Unavailable) as e:
        await gh.open_pull_request(str(work), "o/r", "auco/fix-login", "t", "b")
    assert "이미 있어요" in e.value.message
    scenario(monkeypatch, "odd_url")
    with pytest.raises(PublishUnsure):
        await gh.open_pull_request(str(work), "o/r", "auco/fix-login", "t", "b")


@pytest.mark.anyio
async def test_a_separate_push_address_is_refused_and_an_existing_pr_is_found(gh, monkeypatch, record, tmp_path):
    work, _ = folder_with_branch(tmp_path)
    git("-C", str(work), "remote", "set-url", "--push", "origin", str(tmp_path / "elsewhere.git"))
    with pytest.raises(Unavailable) as e:
        await gh.open_pull_request(str(work), "o/r", "auco/fix-login", "t", "b")
    assert "push 주소" in e.value.message
    git("-C", str(work), "remote", "set-url", "--delete", "--push", "origin", str(tmp_path / "elsewhere.git"))
    scenario(monkeypatch, "pr_exists_found")  # an earlier late try made it: that one is the answer
    assert await gh.open_pull_request(str(work), "o/r", "auco/fix-login", "t", "b") == "https://github.com/o/r/pull/7"
    assert calls(record)[-1]["argv"] == ["api", "repos/o/r/pulls?state=open&head=o:auco/fix-login"]


@pytest.mark.anyio
async def test_an_empty_repository_has_no_default_branch(gh, monkeypatch):
    scenario(monkeypatch, "no_default")
    with pytest.raises(Unavailable):
        await gh.default_branch("o/r")
