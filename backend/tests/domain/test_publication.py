"""📤 발행 rules: the branch from a blank, PR words, the URL check, when 🤖 is suggested, the recipe's stage."""

from __future__ import annotations

import pytest

from app.shared.domain import Conflict, Invalid
from app.work.domain.publication import auto_ready, branch_of, default_body, pr_body, pr_title, pr_url
from app.work.domain.workflow import Node, PublishTarget, Workflow
from app.work.domain.workflow_run import Rating, RunStatus


def test_the_branch_comes_from_a_plain_blank_value():
    assert branch_of(" fix-login ") == "auco/fix-login"
    for bad in ("", "Fix", "a b", "../main", "-x", "x-", "a--b", "a" * 31, "가나", "x;rm"):
        with pytest.raises(Invalid):
            branch_of(bad)


def test_pr_words_are_tidied_and_capped():
    assert pr_title("  로그인\n  고침\u200b ") == "로그인 고침"
    with pytest.raises(Invalid):
        pr_title(" \u200b ")
    with pytest.raises(Invalid):
        pr_title("가" * 201)
    with pytest.raises(Invalid):
        pr_body("가" * 65_001)
    assert len(default_body("가" * 70_000)) == 65_000


def test_only_a_pull_request_of_that_repo_is_kept():
    assert pr_url("o/r", "https://github.com/o/r/pull/12\n") == "https://github.com/o/r/pull/12"
    for odd in ("https://github.com/o/x/pull/1", "https://evil.example/o/r/pull/1", "https://github.com/o/r/pull/1#x"):
        assert pr_url("o/r", odd) is None


class R:
    def __init__(self, id: int, rating: Rating | None, status: RunStatus = RunStatus.DONE) -> None:
        self.id, self.rating, self.status = id, rating, status


def test_auto_is_suggested_after_five_trusted_published_runs():
    good = [R(i, Rating.USED) for i in range(10, 5, -1)]
    assert auto_ready(good, {10, 9, 8, 7, 6})  # type: ignore[arg-type]
    assert not auto_ready(good[:4], {10, 9, 8, 7})  # type: ignore[arg-type]
    assert not auto_ready(good, {10, 9, 8, 7})  # type: ignore[arg-type]  one went up by hand elsewhere
    edited = [R(11, Rating.EDITED), *good]
    assert not auto_ready(edited, {11, 10, 9, 8, 7, 6})  # type: ignore[arg-type]
    failed_between = [R(11, None, RunStatus.FAILED), *good]
    assert auto_ready(failed_between, {10, 9, 8, 7, 6})  # type: ignore[arg-type]  only finished runs count


def wf() -> Workflow:
    return Workflow(office_id=1, title="t", nodes=[Node.of("a", 1, "{이름} 구현", False, 0, 0)], edges=[])


def test_a_stage_beyond_ready_needs_a_target_and_auto_needs_the_suggestion():
    w = wf()
    with pytest.raises(Invalid):
        w.present(None, None, "", "confirm")
    with pytest.raises(Invalid):
        w.present(None, None, "", "confirm", PublishTarget.of("github_pr", "없는칸"))
    w.present(None, None, "", "confirm", PublishTarget.of("github_pr", "이름"))
    assert w.publish_stage == "confirm"
    with pytest.raises(Invalid):
        w.present(None, None, "", "auto")
    with pytest.raises(Conflict):
        w.turn_auto_on(False)
    w.turn_auto_on(True)
    assert w.publish_stage == "auto"
    assert w.turn_auto_off("실패") and w.publish_stage == "confirm" and w.auto_off_reason == "실패"
    assert not w.turn_auto_off("또")
    with pytest.raises(Invalid):
        PublishTarget.of("naver_blog", "이름")


def test_changing_the_target_of_an_automatic_recipe_turns_it_off():
    w = Workflow(office_id=1, title="t", nodes=[Node.of("a", 1, "{이름} {다른} 구현", False, 0, 0)], edges=[])
    w.present(None, None, "", "confirm", PublishTarget.of("github_pr", "이름"))
    w.turn_auto_on(True)
    w.present(None, None, "", None, PublishTarget.of("github_pr", "이름"))  # the same target: still 🤖
    assert w.publish_stage == "auto"
    w.present(None, None, "", None, PublishTarget.of("github_pr", "다른"))
    assert w.publish_stage == "confirm" and "올릴 곳" in w.auto_off_reason
