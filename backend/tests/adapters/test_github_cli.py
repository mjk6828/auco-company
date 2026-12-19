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
