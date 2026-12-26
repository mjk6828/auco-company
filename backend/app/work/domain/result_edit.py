"""✏️ 글 고치기: the owner's own version of a finished run's 결과물. The employee's result stays as it was, and no
prompt ever reads the edit. Docs: docs/specs/2026-12-26-naver-draft.md"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime

from ...shared.domain import Invalid, utcnow

MAX_EDIT = 30_000
EMPTY = "글이 비어 있어요. 원래 글로 돌아가려면 ↩ 원래 글로 되돌리기를 눌러 주세요."
TOO_LONG = f"글은 {MAX_EDIT:,}자까지 저장할 수 있어요."


def clean(text: str) -> str:
    """Line ends as \\n and no NULs; everything else as the owner typed it."""
    return text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")


@dataclass
class ResultEdit:
    run_id: int
    office_id: int
    text: str
    edited_at: datetime = field(default_factory=utcnow)

    @classmethod
    def of(cls, run_id: int, office_id: int, text: str) -> ResultEdit:
        text = clean(text)
        if not text.strip():
            raise Invalid(EMPTY)
        if len(text) > MAX_EDIT:
            raise Invalid(TOO_LONG)
        return cls(run_id, office_id, text)
