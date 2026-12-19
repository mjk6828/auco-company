"""🐙 Importing GitHub issues into the office board (read only, through a fake tracker: never the real GitHub)."""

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
    out = import_(api, o["id"], [3, 3, 4, 99])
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
    for bad in ([], [0], list(range(1, 12))):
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
