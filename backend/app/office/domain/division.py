"""🏢 Divisions (본부): offices grouped so several teams can work on one thing together.

Step 1 is the grouping itself: a name, an emoji, which offices belong (each office to one division at most) and
which member team's 👑 lead heads it. See docs/specs/2026-12-19-division.md.
"""

from __future__ import annotations

import unicodedata
from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional

from ...shared.domain import Invalid, utcnow

MAX_DIVISIONS = 10
MAX_NAME = 20
MAX_EMOJI = 8  # one emoji, joiners and variation selectors included
DEFAULT_EMOJI = "🏢"


def _one_line(text: str) -> str:
    """Visible characters on one line (no control or format characters, emoji joiners kept)."""
    spaced = "".join(" " if c.isspace() else c for c in text)  # line breaks and tabs become spaces
    kept = "".join(c for c in spaced if c == "\u200d" or unicodedata.category(c) not in ("Cc", "Cf"))
    return " ".join(kept.split())


def division_name(raw: str) -> str:
    name = _one_line(raw)
    if not name:
        raise Invalid("본부 이름을 적어 주세요.")
    if len(name) > MAX_NAME:
        raise Invalid(f"본부 이름은 {MAX_NAME}자까지예요.")
    return name


def division_emoji(raw: str) -> str:
    emoji = _one_line(raw).replace(" ", "") or DEFAULT_EMOJI
    if len(emoji) > MAX_EMOJI or any(c.isalnum() for c in emoji):
        raise Invalid("본부 이모지는 이모지 하나로 정해 주세요.")
    return emoji


@dataclass
class Division:
    """Aggregate root: a named group of offices. Members are kept on the offices (`Office.division_id`)."""

    name: str
    emoji: str = DEFAULT_EMOJI
    head_office_id: Optional[int] = None  # that office's 👑 lead heads the division
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)

    @classmethod
    def create(cls, name: str, emoji: str = DEFAULT_EMOJI) -> Division:
        return cls(name=division_name(name), emoji=division_emoji(emoji))

    def rename(self, name: str) -> None:
        self.name = division_name(name)

    def change_emoji(self, emoji: str) -> None:
        self.emoji = division_emoji(emoji)

    def choose_head(self, office_id: Optional[int], members: set[int]) -> None:
        """👑👑 본부장: one of the member teams (its lead does the head's work), or nobody yet."""
        if office_id is not None and office_id not in members:
            raise Invalid("본부장 팀은 이 본부에 속한 팀 중에서 골라 주세요.")
        self.head_office_id = office_id

    def office_left(self, office_id: int) -> None:
        """A member team left (or was closed): if it headed the division, nobody does now."""
        if self.head_office_id == office_id:
            self.head_office_id = None
