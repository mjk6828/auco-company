from time import perf_counter

import pytest

from app.work.domain.candidates import MAX_CANDIDATE, MAX_CANDIDATES, candidates


def names(report: str) -> list[tuple[str, str]]:
    return [(c.name, c.why) for c in candidates(report)]


def test_the_numbered_items_under_the_heading_are_the_candidates():
    report = (
        "# 브리핑\n1. 이건 아님\n\n## 🙋 글감 후보\n고르세요.\n"
        "1. **최저임금 인상** — 월급이 바뀌어요\n   - 출처: https://a.com/1\n"
        "2) 전세대출: 나이 기준이 바뀌어요\n\n3. 유가\n   배럴당 값이 내렸어요\n"
        "### 참고\n이어짐\n## 시장 숫자\n4. 이것도 아님\n"
    )
    assert names(report) == [
        ("최저임금 인상", "월급이 바뀌어요"),
        ("전세대출", "나이 기준이 바뀌어요"),
        ("유가", "배럴당 값이 내렸어요"),
    ]
    first = candidates(report)[0]
    assert first.text == "**최저임금 인상** — 월급이 바뀌어요\n- 출처: https://a.com/1"


@pytest.mark.parametrize(
    ("report", "expected"),
    [
        ("## 글감 후보 3개\n1. 가 — 나\n## 후보에서 뺀 것\n1. 비트코인 — 루머\n## 후보 선정 기준\n1. 생활", ["가"]),
        ("## 후보\n1. 가\n## 제외한 후보\n1. 나", ["가"]),
        ("## 후보\n1. 가 — 나\n   1. 출처 하나\n   2. 출처 둘\n2. 다", ["가", "다"]),
        ("## 후보\n### 1. 최저임금\n\n월급 이야기\n### 2. 전세\n글", ["최저임금", "전세"]),
        ("## 후보\n**1. 최저임금** — 이유\n**2. 전세** — 이유", ["최저임금", "전세"]),
        ("**요약**\n## 후보\n1. 미국-이란 협상: 유가 하락 — 기름값", ["미국-이란 협상: 유가 하락"]),
    ],
)
def test_likely_shapes(report: str, expected: list[str]):
    assert [c.name for c in candidates(report)] == expected


@pytest.mark.parametrize("end", ["\n---\n저장했어요.", "\n\n전체 브리핑은 파일에 저장했어요."])
def test_a_closing_remark_is_not_part_of_the_last_one(end: str):
    assert [c.text for c in candidates("## 후보\n1. 가\n   출처: b" + end)] == ["가\n출처: b"]


@pytest.mark.parametrize("report", ["", "1. 하나\n2. 둘", "## 후보\n없어요", "후보\n1. 하나", "## 후보\n1. 🎉"])
def test_a_report_without_them_has_none(report: str):
    assert candidates(report) == []


def test_only_so_many_and_so_long():
    many = candidates("## 후보\n" + "\n".join(f"{i}. 후보{i} {'가' * 3000}" for i in range(1, 9)))
    assert len(many) == MAX_CANDIDATES and all(len(c.text) <= MAX_CANDIDATE and len(c.name) <= 80 for c in many)


@pytest.mark.parametrize("line", [" - " * 6000, "a" + " " * 19_000 + "b", ": " * 9000])
def test_a_strange_line_is_read_quickly(line: str):
    start = perf_counter()
    candidates("## 후보\n1. x" + line)
    assert perf_counter() - start < 0.3
