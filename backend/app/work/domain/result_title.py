"""🎁 결과물 보관함: the name a finished result goes by, read from its text (agent output: shown as text only).
Docs: docs/specs/2026-12-25-result-shelf.md"""

from __future__ import annotations

import re
import unicodedata
from typing import NamedTuple, Optional

MAX_TITLE = 80
_SCAN = 20_000  # characters looked at: a title is near the top
_LINE = 500  # … and of one line: the patterns below never meet a huge one

_FENCE = re.compile(r"\s{0,3}(?:```|~~~)[`~]*\s*(\S*)")
_HEADING = re.compile(r"\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$")
# "제목", "📝 제목: 캠핑", "[제목] 캠핑", "제목 후보 3개", "영상 제목 (100자)"
_LABEL = re.compile(
    r"[^\w]*(?:(?:블로그|영상|글)\s)?제목\s?(?:후보|안)?\s?(?:\d+\s?(?:개|가지))?\s?(?:\([^()]*\))?\s?[\]】]*"
    r"(?:(?:\s?[:：]|(?<=[\]】])\s)\s?(.*))?$"
)
_OTHER_PARTS = ("본문", "설명", "태그", "올리기 전에 볼 것")  # "## 제목" left empty
_LEAD = re.compile(r"^\s*(?:#{1,6}\s+|[-*+>]\s+|\d{1,3}[.)]\s+)+")
_LINK = re.compile(r"!?\[([^\[\]\n]*)\]\([^()\s]*\)")
_MARKS = re.compile(r"\*\*|__|~~|`")


class _Line(NamedTuple):
    text: str
    level: int  # of a heading; 0: not one
    fence: Optional[str]  # inside ```: the word after it ("" when none)


def plain_line(line: str) -> str:
    """One line without its markdown marks, or invisible characters."""
    text = _MARKS.sub("", _LINK.sub(r"\1", _LEAD.sub("", line)))
    text = "".join(" " if c.isspace() else c for c in text if c.isspace() or unicodedata.category(c)[0] != "C")
    return " ".join(text.split()).strip("*_ ")


def _lines(result: str) -> list[_Line]:
    """The lines with words, without their marks. What a ```카드 says is the picture's, not the post's."""
    out: list[_Line] = []
    fence: Optional[str] = None
    for raw in result[:_SCAN].splitlines():
        line = raw[:_LINE]
        if mark := _FENCE.match(line):
            fence = mark[1].lower() if fence is None else None
            continue
        head = _HEADING.match(line)
        text = plain_line(head[2] if head else line)
        if fence != "카드" and any(c.isalnum() for c in text):
            out.append(_Line(text, len(head[1]) if head else 0, fence))
    return out


def result_title(result: str) -> str:
    """The 제목 칸, else the first heading, else the first line with words. "": there are none."""
    lines = _lines(result)
    outside = [x for x in lines if x.fence is None]
    # the whole answer, or each 칸 to copy, may sit in a ``` block; other code is not looked into for a 제목
    said = _labelled(lines, (None,)) or _labelled(lines, ("", "markdown", "md", "text", "txt"))
    if said:
        return _cut(said)
    for some in (outside, lines):
        if some:
            return _cut(next((x.text for x in some if x.level), some[0].text))
    return ""


def _labelled(lines: list[_Line], fences: tuple[Optional[str], ...]) -> str:
    """What the first filled 제목 칸 says: beside the label, or on the next line (in a ``` block too)."""
    for i, line in enumerate(lines):
        label = _LABEL.match(line.text) if line.fence in fences else None
        if not label:
            continue
        if label[1]:
            return label[1]
        after = lines[i + 1] if i + 1 < len(lines) else None
        if after is None or after.text.rstrip(":： ") in _OTHER_PARTS or _LABEL.match(after.text):
            continue  # empty, or "제목 후보 5개" right under "## 제목": that line's turn is next
        if after.level and line.level >= after.level and line.fence == after.fence:
            continue  # the next part begins: this one was left empty
        return after.text
    return ""


def _cut(text: str) -> str:
    return text if len(text) <= MAX_TITLE else text[: MAX_TITLE - 1].rstrip() + "…"


def matches(query: str, *texts: str) -> bool:
    """Every word of the query is somewhere in the texts."""
    where = _fold(" ".join(texts))
    return all(word in where for word in _fold(query).split())


def _fold(text: str) -> str:
    return unicodedata.normalize("NFC", text).casefold()
