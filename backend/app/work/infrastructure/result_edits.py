"""ResultEditRepository adapter: ✏️ the owner's version of a run's 결과물, one row per edited run."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlmodel import Field, SQLModel, col, delete, select

from ...shared.infrastructure.db import Database
from ..domain.result_edit import ResultEdit


class ResultEditRow(SQLModel, table=True):
    __tablename__ = "result_edit"

    run_id: int = Field(primary_key=True, sa_column_kwargs={"autoincrement": False})
    office_id: int = Field(index=True)
    text: str
    edited_at: datetime


def _edit(r: ResultEditRow) -> ResultEdit:
    return ResultEdit(r.run_id, r.office_id, r.text, r.edited_at)


class SqlResultEditRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def get(self, run_id: int) -> Optional[ResultEdit]:
        with self.db.session() as s:
            row = s.get(ResultEditRow, run_id)
            return _edit(row) if row else None

    def of_runs(self, run_ids: list[int]) -> dict[int, ResultEdit]:
        with self.db.session() as s:
            rows = s.exec(select(ResultEditRow).where(col(ResultEditRow.run_id).in_(run_ids))).all()
            return {r.run_id: _edit(r) for r in rows}

    def save(self, edit: ResultEdit) -> None:
        with self.db.session() as s:
            s.merge(ResultEditRow(**vars(edit)))
            s.commit()

    def delete(self, run_id: int) -> None:
        self._delete(col(ResultEditRow.run_id) == run_id)

    def delete_by_office(self, office_id: int) -> None:
        self._delete(col(ResultEditRow.office_id) == office_id)

    def _delete(self, which) -> None:  # type: ignore[no-untyped-def]
        with self.db.session() as s:
            s.exec(delete(ResultEditRow).where(which))  # type: ignore[call-overload]
            s.commit()
