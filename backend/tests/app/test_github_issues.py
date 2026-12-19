"""🐙 Importing GitHub issues into the office board (read only, through a fake tracker: never the real GitHub)."""

import pytest

from app.work.domain.meeting_brief import GITHUB_NOTE
from app.work.infrastructure.issues import SqlIssueRepository

from ..conftest import Api
from ..fakes import FakeTracker


def import_(api: Api, office_id: int, numbers: list[int], expect: int = 200) -> dict:
    return api.call("POST", f"/api/offices/{office_id}/github/import", expect, json={"numbers": numbers})


def test_status_names_the_repository_or_says_why_not(api: Api, tracker: FakeTracker):
    o = api.office()
    assert api.call("GET", f"/api/offices/{o['id']}/github") == {"repo": "o/r", "ok": True, "reason": ""}
    assert tracker.calls[-1] == ("repo_of", str(api.workdir))  # the office folder, nothing from the request
    tracker.status_ok = False
    assert api.call("GET", f"/api/offices/{o['id']}/github")["reason"] == "로그인 안 됨"
    tracker.down = "이 컴퓨터에서 git을 찾지 못했어요."
    tracker.repo_down = True
    assert api.call("GET", f"/api/offices/{o['id']}/github")["reason"] == "이 컴퓨터에서 git을 찾지 못했어요."
    tracker.down, tracker.repo_down = None, False
    tracker.repo = None
    st = api.call("GET", f"/api/offices/{o['id']}/github")
    assert st["repo"] is None and not st["ok"] and "GitHub 저장소가 아니에요" in st["reason"]
    api.call("GET", "/api/offices/999/github", 404)


def test_list_shows_open_issues_and_what_is_already_imported(api: Api, tracker: FakeTracker):
    o = api.office()
    tracker.put(3, "로그인 버그", "가" * 3000)
    tracker.put(5, "결제")
    tracker.put(6, "닫힘", state="closed")
    import_(api, o["id"], [3])
    items = api.call("GET", f"/api/offices/{o['id']}/github/issues", params={"q": "버그"})
    assert [(i["number"], i["imported_issue_id"] is not None) for i in items] == [(3, True), (5, False)]
    assert items[0]["url"] == "https://github.com/o/r/issues/3" and len(items[0]["body"]) == 1000
    assert tracker.calls[-1] == ("list", "o/r", "버그", 50)
    tracker.repo = None
    api.call("GET", f"/api/offices/{o['id']}/github/issues", 409)


def test_import_makes_open_board_issues_and_skips_with_reasons(api: Api, tracker: FakeTracker):
    o = api.office()
    tracker.put(3, "로그인 버그", "재현 방법")
    tracker.put(4, "닫힌 것", state="closed")
    tracker.put(7, "이상한 상태", state="")
    out = import_(api, o["id"], [3, 3, 4, 7, 99])
    (made,) = out["created"]
    assert (made["title"], made["body"], made["status"], made["priority"]) == (
        "로그인 버그",
        "재현 방법",
        "open",
        "normal",
    )
    assert made["github"]["repo"] == "o/r" and made["github"]["number"] == 3 and made["github"]["state"] == "open"
    assert made["github"]["url"] == "https://github.com/o/r/issues/3"
    assert [(s["number"], s["reason"]) for s in out["skipped"]] == [
        (4, "GitHub에서 닫힌 이슈예요."),
        (7, "GitHub 상태를 알 수 없어요."),
        (99, "GitHub에 그런 이슈가 없어요."),
    ]
    again = import_(api, o["id"], [3])
    assert again["created"] == [] and again["skipped"] == [{"number": 3, "reason": "이미 가져왔어요."}]
    board = api.call("GET", f"/api/offices/{o['id']}/issues")
    assert [i["github"]["number"] for i in board] == [3]
    assert api.runner.requests == []  # importing starts nothing


def test_import_reads_github_again_and_survives_a_gh_that_cannot_answer(api: Api, tracker: FakeTracker):
    o = api.office()
    tracker.put(3)
    tracker.down = "GitHub에서 답을 받지 못했어요."
    out = import_(api, o["id"], [3])
    assert out["created"] == [] and out["skipped"] == [{"number": 3, "reason": "GitHub에서 답을 받지 못했어요."}]
    tracker.down = None
    assert ("get", "o/r", 3) in tracker.calls
    for bad in ([], [0], [3, 10**10], list(range(1, 12))):
        import_(api, o["id"], bad, 400)
    tracker.repo = None
    import_(api, o["id"], [3], 409)


def test_duplicate_rows_are_stopped_by_the_database(api: Api, tracker: FakeTracker, data_dir):  # type: ignore[no-untyped-def]
    from app.shared.domain import Conflict
    from app.shared.infrastructure.db import Database
    from app.work.domain.github import GitHubLink
    from app.work.domain.issue import Issue

    o = api.office()
    tracker.put(3)
    import_(api, o["id"], [3])
    repo = SqlIssueRepository(Database(data_dir))
    try:
        repo.add(Issue.import_github(o["id"], GitHubLink("O/R", 3), tracker.issues[3]))
    except Conflict as e:
        assert e.message == "이미 가져온 GitHub 이슈예요."
    else:
        raise AssertionError("a second row for the same GitHub issue was written")


def test_refresh_updates_words_only_before_work_starts(api: Api, tracker: FakeTracker):
    o = api.office()
    lead = api.hire(o["id"], "하나")
    api.call("POST", f"/api/employees/{lead['id']}/lead", json={"lead": True})
    tracker.put(3, "옛 제목", "옛 본문")
    issue = import_(api, o["id"], [3])["created"][0]
    tracker.put(3, "새 제목", "새 본문")
    fresh = api.call("POST", f"/api/issues/{issue['id']}/github/refresh")
    assert (fresh["title"], fresh["body"]) == ("새 제목", "새 본문")
    api.runner.hold = True
    api.call("POST", f"/api/issues/{issue['id']}/start", json={"rounds": 1})
    api.wait(lambda: api.runner.requests != [], "the meeting opens")
    assert GITHUB_NOTE in api.runner.requests[0].prompt and "GitHub: o/r#3" in api.runner.requests[0].prompt
    tracker.put(3, "또 바뀜", "또", state="closed")
    later = api.call("POST", f"/api/issues/{issue['id']}/github/refresh")
    assert later["title"] == "새 제목" and later["github"]["state"] == "closed"
    del tracker.issues[3]
    api.call("POST", f"/api/issues/{issue['id']}/github/refresh", 409)
    own = api.call("POST", f"/api/offices/{o['id']}/issues", 201, json={"title": "내 이슈"})
    api.call("POST", f"/api/issues/{own['id']}/github/refresh", 409)
    assert own["github"] is None


def test_one_bad_number_never_loses_the_ones_already_made(api: Api, tracker: FakeTracker):
    o = api.office()
    tracker.put(3)
    tracker.put(5)
    tracker.fail_on = {5: "GitHub에서 답을 받지 못했어요."}
    out = import_(api, o["id"], [3, 5])
    assert [i["github"]["number"] for i in out["created"]] == [3]
    assert out["skipped"] == [{"number": 5, "reason": "GitHub에서 답을 받지 못했어요."}]


def test_a_broken_link_row_does_not_break_the_board(api: Api, tracker: FakeTracker, data_dir):  # type: ignore[no-untyped-def]
    from sqlalchemy import text

    from app.shared.infrastructure.db import Database

    o = api.office()
    tracker.put(3)
    import_(api, o["id"], [3])
    api.call("POST", f"/api/offices/{o['id']}/issues", 201, json={"title": "내 이슈"})
    with Database(data_dir).engine.begin() as c:
        c.execute(text("update issue set gh_repo = 'bad name' where gh_number = 3"))
    assert [i["title"] for i in api.call("GET", f"/api/offices/{o['id']}/issues")] == ["내 이슈"]


def reported(api: Api, tracker: FakeTracker, data_dir) -> dict:  # type: ignore[no-untyped-def]
    """An imported issue whose lead has reported (set straight in the test DB: the meeting flow has its own tests)."""
    from app.shared.infrastructure.db import Database
    from app.work.domain.issue import IssueStatus

    o = api.office()
    tracker.put(3)
    made = import_(api, o["id"], [3])["created"][0]
    repo = SqlIssueRepository(Database(data_dir))
    issue = repo.get(made["id"])
    assert issue is not None
    issue.status, issue.report = IssueStatus.REVIEW, "[완료] 로그인 버그 — 고쳤어요"
    repo.save(issue)
    return made


def test_the_owner_posts_the_report_they_checked(api: Api, tracker: FakeTracker, data_dir):  # type: ignore[no-untyped-def]
    i = reported(api, tracker, data_dir)
    out = api.call("POST", f"/api/issues/{i['id']}/github/comment", json={"body": "  고친 보고\u202e  "})
    assert tracker.posted == [("o/r", 3, "고친 보고")]  # the saved link's place, the owner's words
    assert out["github"]["comment_url"] == "https://github.com/o/r/issues/3#issuecomment-1"
    assert out["github"]["commented_at"] is not None and out["status"] == "review"
    api.call("POST", f"/api/issues/{i['id']}/github/comment", json={"body": "또"})  # again is allowed (the screen asks)
    assert len(tracker.posted) == 2
    api.call("POST", f"/api/issues/{i['id']}/github/comment", 400, json={"body": " "})
    assert len(tracker.posted) == 2


def test_posting_needs_a_linked_issue_with_a_report(api: Api, tracker: FakeTracker):
    o = api.office()
    tracker.put(3)
    made = import_(api, o["id"], [3])["created"][0]
    api.call("POST", f"/api/issues/{made['id']}/github/comment", 409, json={"body": "보고"})  # still open
    own = api.call("POST", f"/api/offices/{o['id']}/issues", 201, json={"title": "내 이슈"})
    api.call("POST", f"/api/issues/{own['id']}/github/comment", 409, json={"body": "보고"})
    api.call("POST", f"/api/issues/{own['id']}/github/close", 409)
    api.call("POST", "/api/issues/999/github/comment", 404, json={"body": "보고"})
    assert tracker.posted == [] and tracker.closed == []


def test_close_on_github_only_after_finishing_here(api: Api, tracker: FakeTracker, data_dir):  # type: ignore[no-untyped-def]
    i = reported(api, tracker, data_dir)
    api.call("POST", f"/api/issues/{i['id']}/github/close", 409)  # still in review
    api.call("POST", f"/api/issues/{i['id']}/done")
    tracker.down = "이 저장소에 쓸 권한이 없어요."
    r = api.c.post(f"/api/issues/{i['id']}/github/close")
    assert r.status_code == 503 and r.json()["detail"] == "이 저장소에 쓸 권한이 없어요."
    assert api.call("GET", f"/api/issues/{i['id']}")["issue"]["status"] == "done"  # done here stays done
    tracker.down = None
    out = api.call("POST", f"/api/issues/{i['id']}/github/close")  # 다시 닫기
    assert tracker.closed == [("o/r", 3)] and out["github"]["state"] == "closed"


@pytest.mark.anyio
async def test_a_second_press_while_posting_is_turned_away(tmp_path):  # type: ignore[no-untyped-def]
    import asyncio

    from app.migrate import upgrade_db
    from app.shared.domain import Conflict
    from app.shared.events import EventBus
    from app.shared.infrastructure.db import Database
    from app.work.application.github import OneWrite, PostGitHubReport
    from app.work.domain.github import GitHubLink, TrackerIssue
    from app.work.domain.issue import Issue, IssueStatus

    class Slow(FakeTracker):
        gate: asyncio.Event

        async def comment(self, repo: str, number: int, body: str):  # type: ignore[no-untyped-def]
            await self.gate.wait()
            return await super().comment(repo, number, body)

    db = Database(tmp_path)
    upgrade_db(db.engine)
    repo = SqlIssueRepository(db)
    issue = Issue.import_github(1, GitHubLink("o/r", 3), TrackerIssue(3, "t", "b", "open"))
    issue.status, issue.report = IssueStatus.REVIEW, "보고"
    repo.add(issue)
    slow = Slow()
    slow.gate = asyncio.Event()
    post = PostGitHubReport(repo, slow, EventBus(), OneWrite())
    first = asyncio.create_task(post(issue.id or 0, "보고"))
    await asyncio.sleep(0)
    with pytest.raises(Conflict):
        await post(issue.id or 0, "보고")
    slow.gate.set()
    await first
    assert len(slow.posted) == 1
    await post(issue.id or 0, "또")  # once the first is back, the owner may post again
    assert len(slow.posted) == 2


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"
