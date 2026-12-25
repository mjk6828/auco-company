"""🙋 골라 주기: the things to choose from in a step's report ("## 후보" and a numbered list under it).
The report is agent output: shown as text only, and the one picked goes on in a data block.
Docs: docs/specs/2026-12-25-pick-topic.md"""

from __future__ import annotations

import re
from dataclasses import dataclass

from .result_title import plain_line

MAX_CANDIDATES = 5
MAX_NAME = 80
MAX_WHY = 200
MAX_CANDIDATE = 1500  # its whole text, as handed on
_LINE = 1000

_HEADING = re.compile(r"\s{0,3}(#{1,6})\s+(\S.*)$")
# "후보", "🙋 글감 후보 3개", "블로그 후보 (고르세요)"; not "후보에서 뺀 것", "후보 선정 기준"
_OFFER = re.compile(r"[^\w]*(?:\w+\s){0,3}후보\s?(?:\d+\s?(?:개|가지))?\s?(?:\([^()]*\))?[^\w]*$")
_LEFT_OUT = re.compile(r"뺀|제외|탈락")
# "1. 이름", "2) 이름", "**1. 이름** — 이유", "### 1. 이름"
_ITEM = re.compile(r"(\s*)(#{1,6}\s+)?(\*\*)?(\d{1,2})[.)]\s+(\S.*)$")
_RULE = re.compile(r"\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$")
_SPLITS = (re.compile(r"\s[—–-]\s"), re.compile(r"\s?[:：]\s"))


@dataclass(frozen=True)
class Candidate:
    name: str
    why: str
    text: str  # every line of it


def candidates(report: str) -> list[Candidate]:
    """The numbered items under the last 후보 heading that has some (none: the owner writes the pick instead)."""
    lines = [x[:_LINE] for x in report.splitlines()]
    found: list[list[str]] = []
    for i, line in enumerate(lines):
        head = _HEADING.match(line)
        name = plain_line(head[2]) if head else ""
        if head and _OFFER.match(name) and not _LEFT_OUT.search(name):
            found = _items(lines[i + 1 :], len(head[1])) or found
    out = []
    for first, *rest in found:
        name, why = _named(first)
        if any(c.isalnum() for c in name):
            why = why or (plain_line(rest[0]) if rest else "")
            out.append(Candidate(_cut(name, MAX_NAME), _cut(why, MAX_WHY), "\n".join([first, *rest])[:MAX_CANDIDATE]))
    return out[:MAX_CANDIDATES]


def _items(lines: list[str], level: int) -> list[list[str]]:
    """Each item's lines, up to the next part. Numbers further in than the first item's are its own sub-list, and
    a line at the margin after an empty one is no longer part of the item (a closing remark)."""
    items: list[list[str]] = []
    indent, headed, blank, closed = 0, False, False, False
    for line in lines:
        item = _ITEM.match(line)
        if item and items and (len(item[1]) > indent or bool(item[2]) != headed):
            item = None
        head = _HEADING.match(line)
        if _RULE.match(line) or (head and len(head[1]) <= level):
            break
        if item:
            if not items:
                indent, headed = len(item[1]), bool(item[2])
            items.append([(item[3] or "") + item[5]])
            closed = False
        elif not line.strip():
            blank = True
            continue
        elif items:
            closed = closed or (blank and not headed and not line[0].isspace())
            if not closed:
                items[-1].append(line.strip())
        blank = False
    return items


def _named(line: str) -> tuple[str, str]:
    """ "**이름** — 이유" → both (a spaced dash first: a name may hold a colon)."""
    text = plain_line(line)
    for split in _SPLITS:
        name, *why = split.split(text, maxsplit=1)
        if why and name.strip():
            return name.strip(), why[0].strip()
    return text, ""


def _cut(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"
