"""🎁 결과물 보관함: the name a finished result goes by, read from its text (agent output: shown as text only).
Docs: docs/specs/2026-12-25-result-shelf.md"""

from __future__ import annotations

import re
import unicodedata

MAX_TITLE = 80
_SCAN = 20_000  # characters looked at: a title is near the top

_FENCE = re.compile(r"\s{0,3}(```|~~~)")
_HEADING = re.compile(r"\s{0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$")
_LABEL = re.compile(r"[^\w]*제목\s*(?:[:：]\s*(.*))?$")  # "제목", "📝 제목: 캠핑"
_OTHER_PARTS = ("본문", "태그", "올리기 전에 볼 것")  # "## 제목" left empty
_LEAD = re.compile(r"^\s*(?:#{1,6}\s+|[-*+>]\s+|\d{1,3}[.)]\s+)+")
_LINK = re.compile(r"!?\[([^\[\]\n]*)\]\([^()\s]*\)")
_MARKS = re.compile(r"\*\*|__|~~|`")


def _plain(line: str) -> str:
    """One line without its markdown marks, or invisible characters."""
    text = _MARKS.sub("", _LINK.sub(r"\1", _LEAD.sub("", line)))
    text = "".join(" " if c.isspace() else c for c in text if c.isspace() or unicodedata.category(c)[0] != "C")
    return " ".join(text.split()).strip("*_ ")


def _has_words(text: str) -> bool:
    return any(c.isalnum() for c in text)


def result_title(result: str) -> str:
    """The 제목 칸, else the first heading, else the first line with words. "": there are none."""
    every, lines, fenced = result[:_SCAN].splitlines(), [], False
    for line in every:
        if _FENCE.match(line):
            fenced = not fenced
        elif not fenced:
            lines.append(line)
    # the whole answer may sit in one ``` block
    return _title_in(lines) or _title_in([x for x in every if not _FENCE.match(x)])


def _title_in(lines: list[str]) -> str:
    heading = first = ""
    for i, line in enumerate(lines):
        head = _HEADING.match(line)
        text = _plain(head[1] if head else line)
        if not _has_words(text):
            continue
        label = _LABEL.match(text)
        if label:
            said = label[1] or next((t for t in map(_plain, lines[i + 1 :]) if _has_words(t)), "")
            if said and said not in _OTHER_PARTS:
                return _cut(said)
        first = first or text
        if head and not heading:
            heading = text
    return _cut(heading or first)


def _cut(text: str) -> str:
    return text if len(text) <= MAX_TITLE else text[: MAX_TITLE - 1].rstrip() + "…"


def matches(query: str, *texts: str) -> bool:
    """Every word of the query is somewhere in the texts."""
    where = _fold(" ".join(texts))
    return all(word in where for word in _fold(query).split())


def _fold(text: str) -> str:
    return unicodedata.normalize("NFC", text).casefold()
