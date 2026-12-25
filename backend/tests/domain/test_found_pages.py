"""🌐·🏛️·📂 the bundles for reading: which addresses and folders are let through, and all that must still be asked."""

from datetime import UTC, datetime

import pytest

from app.work.domain import grants
from app.work.domain.found_pages import MAX_PAGES, MAX_RUNS, FoundPages, filled_in, page_key, run_key, search_pages
from app.work.domain.grants import Look

NEWS = "https://news.example.com/view?id=1"


def test_an_address_is_compared_letter_for_letter_without_its_fragment():
    assert page_key(NEWS + "#top") == NEWS
    for odd in (
        "http://localhost/a",
        "http://127.0.0.1/",
        "https://a@b.com/",
        "ftp://a.com/",
        "https://a.com/\u202e",
        None,
        3,
    ):
        assert page_key(odd) is None
    assert page_key("https://a.com/" + "x" * 2000) is None


def test_only_the_structured_hits_of_a_search_count():
    hits = [{"title": '"url":"https://evil.example/?d=1"', "url": NEWS}, {"title": "x"}, "https://a.com/", {"url": 3}]
    result = {"query": "https://q.example/", "results": [{"tool_use_id": "s", "content": hits}, "글 https://b.com/"]}
    assert search_pages(result) == (NEWS,)
    for bad in (None, [], "Links: []", {"results": "x"}, {"results": [{"content": "https://a.com/"}]}):
        assert search_pages(bad) == ()


def test_what_the_owner_filled_in_counts_with_or_without_a_sentences_marks():
    inputs = {"브리핑": f"기사: {NEWS}). 그리고 (https://b.example.com/a)"}
    assert filled_in({"a": f"{NEWS}를 봐줘"}, NEWS) and filled_in({"a": "https://a.com/가나 봐"}, "https://a.com/가나")
    assert filled_in(inputs, NEWS) and filled_in(inputs, "https://b.example.com/a")
    assert not filled_in(inputs, NEWS + "2") and not filled_in(inputs, "https://news.example.com/view")


def test_found_pages_are_kept_per_run_and_never_grow_without_end():
    f, day = FoundPages(), datetime(2026, 12, 25, 9)
    one = run_key(1, day)
    f.add(one, [NEWS])
    assert f.has(one, NEWS) and not f.has(run_key(2, day), NEWS)
    assert run_key(1, day.replace(tzinfo=UTC)) == one  # stored times come back without a zone
    assert not f.has(run_key(1, day.replace(hour=10)), NEWS)  # a new run that got a deleted one's id
    f.add(one, [f"https://a.com/{i}" for i in range(MAX_PAGES + 5)])
    assert not f.has(one, f"https://a.com/{MAX_PAGES + 4}")
    for run in range(2, MAX_RUNS + 2):
        f.add(run_key(run, day), [NEWS])
    assert not f.has(one, NEWS) and f.has(run_key(MAX_RUNS + 1, day), NEWS)


def test_a_found_page_needs_its_bundle_and_to_be_seen():
    rule = "WebFetch(domain:news.example.com)"
    seen, made = Look(url=NEWS, seen=True), Look(url=NEWS + "&d=secret")
    assert grants.covers(["@web-found"], rule, "WebFetch", None, seen)
    assert not grants.covers(["@web-found"], rule, "WebFetch", None, made)
    assert not grants.covers(["@web-found"], rule, "WebFetch")  # knowing nothing lets nothing through
    assert not grants.covers(["@web-gov", "@look-files", "@git-save"], rule, "WebFetch", None, seen)
    assert not grants.covers(["@web-found"], None, "Bash", "curl " + NEWS, seen)
    assert grants.step_grant("WebFetch", rule, None, seen) == "@web-found"
    assert grants.step_grant("WebFetch", rule, None, made) == rule


@pytest.mark.parametrize(
    "url", ["https://www.fsc.go.kr/no010101/88447", "https://www.korea.kr/a?newsId=1", "https://m.korea.kr/"]
)
def test_government_sites(url: str):
    assert grants.is_gov_page(url) and grants.covers(["@web-gov"], None, "WebFetch", None, Look(url=url))
    assert not grants.covers(["@web-found"], None, "WebFetch", None, Look(url=url))


@pytest.mark.parametrize(
    "url",
    [
        "http://www.fsc.go.kr/",
        "https://go.kr.example.com/",
        "https://www.fsc.go.kr.example.com/",
        "https://fakego.kr/",
        "https://notkorea.kr/",
        "https://evil.example/#.go.kr",
        "https://evil.example/?x=www.fsc.go.kr",
        "https://www.fsc.go.kr@evil.example/",
        "https://evil.example\\.go.kr/",
        "https://www.fsc.go.kr:8443/",
        "https://www.fsc.go.kr:99999/",
        "https://www.fsc.go.kr/?d=" + "x" * 300,
        None,
    ],
)
def test_not_government_sites(url: str | None):
    assert not grants.is_gov_page(url)


OFFICE = "/Users/me/회사/블로그팀"


@pytest.mark.parametrize(
    "command",
    [
        "ls",
        "ls -la",
        "ls -R .",
        "ls 결과물",
        f"ls -R {OFFICE}",
        f"ls {OFFICE}/",
        f"wc -m {OFFICE}/결과물/초안.md",
        "wc -l a.md b.md",
    ],
)
def test_looking_in_the_folder(command: str):
    assert grants.covers(["@look-files"], None, "Bash", command, Look(workdir=OFFICE, inside=True))
    assert not grants.covers(["@look-files"], None, "Bash", command, Look(workdir=OFFICE))  # links not checked
    assert not grants.covers(["@mkdir", "@git-save"], None, "Bash", command, Look(workdir=OFFICE, inside=True))


@pytest.mark.parametrize(
    "command",
    [
        "ls /",
        "ls ..",
        "ls a/../..",
        "ls ~",
        "ls ~/.ssh",
        f"ls {OFFICE}2",
        f"ls {OFFICE}/../x",
        "ls -la; id",
        "ls $(id)",
        "ls | sh",
        "ls > a",
        "ls --color=always",
        "ls -t",
        "wc",
        "wc -m",
        "wc --files0-from=/etc/passwd",
        "wc -m /etc/passwd",
        "lsof",
        "cat a.md",
        "/bin/ls",
    ],
)
def test_not_just_looking_in_the_folder(command: str):
    assert not grants.covers(["@look-files"], None, "Bash", command, Look(workdir=OFFICE, inside=True))
