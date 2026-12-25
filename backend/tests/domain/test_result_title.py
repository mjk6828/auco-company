import unicodedata
from time import perf_counter

import pytest

from app.work.domain.result_title import MAX_TITLE, matches, result_title


@pytest.mark.parametrize(
    ("result", "title"),
    [
        ("글을 다듬었어요.\n\n## 제목\n**캠핑 준비물** 다섯 가지\n\n## 본문\n### 하나\n글", "캠핑 준비물 다섯 가지"),
        ("## 제목\n\n### 캠핑\n\n## 본문\n글", "캠핑"),
        ("## 📝 제목: 캠핑\n## 본문\n글", "캠핑"),
        ("**제목:** 캠핑 `팁`\n**설명:** 글", "캠핑 팁"),
        ("1. 제목\n- 첫 후보\n- 둘째 후보", "첫 후보"),
        ("## 제목\n\n## 본문\n글", "제목"),  # left empty
        ("검토했어요.\n\n# [조사 결과](https://a.com) ##\n글", "조사 결과"),
        ("제목을 정했어요.\n둘째 줄", "제목을 정했어요."),  # words, not the 칸
        ("\n---\n🎉\n> 첫 줄\n둘째 줄", "첫 줄"),
        ("```\n# 코드 설명\n```\n글", "글"),
        ("```markdown\n## 제목\n캠핑\n```", "캠핑"),  # all of it in one block
        ("a\u202eb\u200b\tc", "ab c"),
        ("<b>글</b>", "<b>글</b>"),  # shown as text
        ("1. 제목 후보 3개\n   - 캠핑 첫걸음\n   - 캠핑 준비\n2. 본문\n글", "캠핑 첫걸음"),
        ("## 제목\n제목 후보 5개 (40자 안)\n1. 캠핑\n2. 낚시\n## 설명\n글", "캠핑"),
        ("## 제목 (3개)\n1. 캠핑\n2. 낚시", "캠핑"),
        ("**[제목]**\n캠핑", "캠핑"),
        ("[제목] 캠핑\n[본문] 글", "캠핑"),
        ("영상 제목 후보 3가지:\n- 캠핑", "캠핑"),
        ("## 제목\n```\n캠핑\n```\n## 설명\n```\n글\n```", "캠핑"),  # each 칸 in its own block
        ("## 제목\n## 요약\n글", "제목"),
        ("완성했어요.\n```markdown\n## 제목\n캠핑\n```", "캠핑"),
        ("# 캠핑 이야기\n```카드\n제목: 세 단계\n```\n글", "캠핑 이야기"),
        ("# 설정 방법\n```yaml\n제목: 예시\n```", "설정 방법"),
        ("제목을 바꾸는 방법\n글", "제목을 바꾸는 방법"),
        ("🎉\n---", ""),
        ("", ""),
    ],
)
def test_the_title_is_read_from_the_result(result: str, title: str):
    assert result_title(result) == title


def test_a_long_title_is_cut():
    title = result_title("# " + "가" * 200)
    assert len(title) == MAX_TITLE and title.endswith("…")


def test_every_word_of_the_query_must_be_there():
    assert matches("", "아무거나") and matches("  ", "아무거나")
    assert matches("글 캠핑", "캠핑 준비물", "블로그 글") and not matches("캠핑 낚시", "캠핑 준비물")
    assert matches("API", "api 정리") and matches(unicodedata.normalize("NFD", "캠핑"), "캠핑 준비물")


@pytest.mark.parametrize("hostile", ["# a" + " " * 19_000 + "b", "제목" + " (" * 9_000, "[" * 19_000, "1. " * 6_000])
def test_a_strange_line_is_read_quickly(hostile: str):
    start = perf_counter()
    result_title(hostile)
    assert perf_counter() - start < 0.2
