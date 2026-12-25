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
_ITEM = re.compile(r"(\s{0,3})(\d{1,2})[.)]\s+(\S.*)$")
_SPLIT = re.compile(r"\s+[—–-]\s+|\s*[:：]\s+")


@dataclass(frozen=True)
class Candidate:
    name: str
    why: str
    text: str  # every line of it


def candidates(report: str) -> list[Candidate]:
    """The numbered items under the last heading that says 후보 (none: the owner writes the pick instead)."""
    lines = [x[:_LINE] for x in report.splitlines()]
    start = level = None
    for i, line in enumerate(lines):
        head = _HEADING.match(line)
        if head and "후보" in head[2]:
            start, level = i + 1, len(head[1])
    if start is None or level is None:
        return []
    items: list[list[str]] = []
    for line in lines[start:]:
        head = _HEADING.match(line)
        if head and len(head[1]) <= level:
            break
        item = _ITEM.match(line)
        if item:
            items.append([item[3]])
        elif items and line.strip():
            items[-1].append(line.strip())
    out = []
    for first, *rest in items:
        name, why = _named(first)
        if any(c.isalnum() for c in name):
            why = why or (plain_line(rest[0]) if rest else "")
            out.append(Candidate(_cut(name, MAX_NAME), _cut(why, MAX_WHY), "\n".join([first, *rest])[:MAX_CANDIDATE]))
    return out[:MAX_CANDIDATES]


def _named(line: str) -> tuple[str, str]:
    """ "**이름** — 이유" → both."""
    text = plain_line(line)
    parts = _SPLIT.split(text, maxsplit=1)
    return (parts[0], parts[1]) if len(parts) == 2 and parts[0] else (text, "")


def _cut(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"
