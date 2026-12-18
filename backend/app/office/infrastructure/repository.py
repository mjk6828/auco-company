from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlmodel import Field, SQLModel, select

from ...shared.domain import utcnow
from ...shared.infrastructure.db import Database
from ..domain.office import Office, WorkDir


class OfficeRow(SQLModel, table=True):
    __tablename__ = "office"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    workdir: str
    theme: str = "mint"
    created_at: datetime = Field(default_factory=utcnow)


def _to_domain(row: OfficeRow) -> Office:
    return Office(id=row.id, name=row.name, workdir=WorkDir(row.workdir), theme=row.theme, created_at=row.created_at)


class SqlOfficeRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def get(self, office_id: int) -> Optional[Office]:
        with self.db.session() as s:
            row = s.get(OfficeRow, office_id)
            return _to_domain(row) if row else None

    def list(self) -> list[Office]:
        with self.db.session() as s:
            return [_to_domain(r) for r in s.exec(select(OfficeRow).order_by(OfficeRow.id)).all()]

    def add(self, office: Office) -> Office:
        with self.db.session() as s:
            row = OfficeRow(
                name=office.name, workdir=office.workdir.path, theme=office.theme, created_at=office.created_at
            )
            s.add(row)
            s.commit()
            office.id = row.id
            return office

    def save(self, office: Office) -> None:
        with self.db.session() as s:
            row = s.get(OfficeRow, office.id)
            if row is None:
                return
            row.name, row.workdir, row.theme = office.name, office.workdir.path, office.theme
            s.add(row)
            s.commit()

    def delete(self, office_id: int) -> None:
        with self.db.session() as s:
            row = s.get(OfficeRow, office_id)
            if row:
                s.delete(row)
                s.commit()
