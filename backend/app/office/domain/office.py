from __future__ import annotations

import unicodedata
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Optional

from ...shared.domain import Conflict, Invalid, utcnow
from ...shared.prompt_blocks import visible_text
from .division import MAX_EMOJI, one_line

MAX_BLURB = 100
MAX_BRIEF = 1000  # 📋 일 메모: the owner's standing rules for this team's work
DEFAULT_ICON = "🏠"
THEMES = ("mint", "peach", "lavender", "sky", "lemon")


@dataclass(frozen=True)
class WorkDir:
    """The local folder a team works in."""

    path: str

    @staticmethod
    def of(raw: str) -> WorkDir:
        p = Path(raw.strip()).expanduser()
        if not p.is_absolute():
            raise Invalid("작업 폴더는 절대 경로로 입력해 주세요.")
        if not p.is_dir():
            raise Invalid(f"폴더가 존재하지 않아요: {p}")
        return WorkDir(str(p.resolve()))

    def exists(self) -> bool:
        return Path(self.path).is_dir()


def _theme(raw: str) -> str:
    if raw not in THEMES:
        raise Invalid(f"테마는 {', '.join(THEMES)} 중 하나여야 해요.")
    return raw


@dataclass
class Office:
    """Aggregate root: a team room bound to one local folder."""

    name: str
    workdir: WorkDir
    theme: str = "mint"
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)
    division_id: Optional[int] = None  # 🏢 the division it belongs to (one at most)
    blurb: str = ""  # one line about the team, shown to other teams' leads in division meetings
    icon: str = DEFAULT_ICON  # 📋 the "내 일" card's emoji
    brief: str = ""  # 📋 일 메모: owner's words, told to every employee before each work task

    def describe(self, blurb: str) -> None:
        spaced = "".join(" " if c.isspace() else c for c in blurb)
        text = " ".join("".join(c for c in spaced if unicodedata.category(c) not in ("Cc", "Cf")).split())
        if len(text) > MAX_BLURB:
            raise Invalid(f"팀 소개는 {MAX_BLURB}자까지예요.")
        self.blurb = text

    def join(self, division_id: Optional[int]) -> Optional[int]:
        """Move to a division (or out of any, with None). Returns the division it left, if any."""
        left = self.division_id if self.division_id != division_id else None
        self.division_id = division_id
        return left

    def set_icon(self, raw: str) -> None:
        icon = one_line(raw).replace(" ", "") or DEFAULT_ICON
        if len(icon) > MAX_EMOJI or any(c.isalnum() for c in icon):
            raise Invalid("아이콘은 이모지 하나로 정해 주세요.")
        self.icon = icon

    def write_brief(self, raw: str) -> None:
        text = visible_text(raw).strip()
        if len(text) > MAX_BRIEF:
            raise Invalid(f"일 메모는 {MAX_BRIEF}자까지 적을 수 있어요.")
        self.brief = text

    @classmethod
    def open(
        cls, name: str, workdir: WorkDir, theme: str = "mint", icon: str = DEFAULT_ICON, brief: str = ""
    ) -> Office:
        office = cls(name=name.strip() or "새 팀", workdir=workdir, theme=_theme(theme))
        office.set_icon(icon)
        office.write_brief(brief)
        return office

    def rename(self, name: str) -> None:
        if not name.strip():
            raise Invalid("팀 이름을 입력해 주세요.")
        self.name = name.strip()

    def move_to(self, workdir: WorkDir) -> None:
        self.workdir = workdir

    def repaint(self, theme: str) -> None:
        self.theme = _theme(theme)

    def ensure_closable(self, working_count: int) -> None:
        if working_count > 0:
            raise Conflict("일하고 있는 직원이 있어서 사무실을 닫을 수 없어요.")
