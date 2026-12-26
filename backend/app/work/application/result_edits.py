"""✏️ 글 고치기 use case. Docs: docs/specs/2026-12-26-naver-draft.md"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from ...shared.domain import Conflict, Invalid, NotFound, iso
from ...shared.events import EventBus
from ..domain.events import ResultEdited
from ..domain.ports import ResultEditRepository, RunRepository, TaskRepository
from ..domain.result_edit import ResultEdit, clean
from ..domain.workflow_run import RunStatus

NOT_DONE = "끝까지 마친 실행의 결과물만 고칠 수 있어요."
NO_RESULT = "고칠 결과물이 없어요."
CHANGED = "그사이 다른 창에서 글이 바뀌었어요. 적던 글을 복사해 두고 취소한 뒤, 바뀐 글에서 다시 고쳐 주세요."
CHANGED_BACK = "그사이 다른 창에서 글이 바뀌었어요. 바뀐 글을 확인하고 다시 눌러 주세요."


@dataclass(frozen=True)
class EditedView:
    text: str  # the owner's words over agent output: text only
    edited_at: Optional[str]  # send as `base` with the next change


def edited_view(e: Optional[ResultEdit]) -> Optional[EditedView]:
    return EditedView(e.text, iso(e.edited_at)) if e else None


class EditResult:
    """✏️ saves the owner's version of a finished run's 결과물; `text` None goes back to the employee's own (so does
    the same text). `base`: the edit it was written over (None: the original), so two windows can't undo each other.
    Asking for what is already so is fine whatever `base` says: the first answer may have been lost on the way.
    Nothing is awaited between the check and the write, so nothing comes between them."""

    def __init__(self, runs: RunRepository, tasks: TaskRepository, edits: ResultEditRepository, bus: EventBus) -> None:
        self.runs, self.tasks, self.edits, self.bus = runs, tasks, edits, bus

    async def __call__(self, run_id: int, text: Optional[str], base: Optional[str]) -> Optional[EditedView]:
        run = self.runs.get(run_id)
        if run is None:
            raise NotFound("워크플로우 실행 기록을 찾을 수 없어요.")
        if run.status is not RunStatus.DONE:
            raise Conflict(NOT_DONE)
        original = self.tasks.results_of_runs([run_id]).get((run_id, run.result_node() or ""), "")
        if not original.strip():
            raise Invalid(NO_RESULT)
        edit = None if text is None else ResultEdit.of(run_id, run.office_id, text)
        if edit is not None and edit.text == clean(original):
            edit = None
        now = self.edits.get(run_id)
        if (edit.text if edit else None) == (now.text if now else None):
            return edited_view(now)
        if (iso(now.edited_at) if now else None) != base:
            raise Conflict(CHANGED if text is not None else CHANGED_BACK)
        if edit is None:
            self.edits.delete(run_id)
        else:
            self.edits.save(edit)
        await self.bus.publish(ResultEdited(run=run))
        return edited_view(edit)
