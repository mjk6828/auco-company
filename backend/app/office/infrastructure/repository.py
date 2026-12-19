from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlmodel import Field, SQLModel, col, select, update

from ...shared.domain import utcnow
from ...shared.infrastructure.db import Database
from ..domain.division import Division
from ..domain.office import Office, WorkDir


class OfficeRow(SQLModel, table=True):
    __tablename__ = "office"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    workdir: str
    theme: str = "mint"
    created_at: datetime = Field(default_factory=utcnow)
    division_id: Optional[int] = Field(default=None, index=True)
    blurb: str = Field(default="", sa_column_kwargs={"server_default": ""})
    icon: str = Field(default="🏠", sa_column_kwargs={"server_default": "🏠"})
    brief: str = Field(default="", sa_column_kwargs={"server_default": ""})


class DivisionRow(SQLModel, table=True):
    __tablename__ = "division"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    emoji: str = "🏢"
    head_office_id: Optional[int] = None
    created_at: datetime = Field(default_factory=utcnow)


def _to_domain(row: OfficeRow) -> Office:
    return Office(
        id=row.id,
        name=row.name,
        workdir=WorkDir(row.workdir),
        theme=row.theme,
        created_at=row.created_at,
        division_id=row.division_id,
        blurb=row.blurb or "",
        icon=row.icon or "🏠",
        brief=row.brief or "",
    )


def _division(row: DivisionRow) -> Division:
    return Division(
        id=row.id, name=row.name, emoji=row.emoji, head_office_id=row.head_office_id, created_at=row.created_at
    )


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
                name=office.name,
                workdir=office.workdir.path,
                theme=office.theme,
                created_at=office.created_at,
                division_id=office.division_id,
                blurb=office.blurb,
                icon=office.icon,
                brief=office.brief,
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
            row.division_id, row.blurb = office.division_id, office.blurb
            row.icon, row.brief = office.icon, office.brief
            s.add(row)
            s.commit()

    def delete(self, office_id: int) -> None:
        with self.db.session() as s:
            row = s.get(OfficeRow, office_id)
            if row:
                s.delete(row)
                s.commit()


class SqlDivisionRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def get(self, division_id: int) -> Optional[Division]:
        with self.db.session() as s:
            row = s.get(DivisionRow, division_id)
            return _division(row) if row else None

    def list(self) -> list[Division]:
        with self.db.session() as s:
            return [_division(r) for r in s.exec(select(DivisionRow).order_by(col(DivisionRow.id))).all()]

    def add(self, division: Division) -> Division:
        with self.db.session() as s:
            row = DivisionRow(
                name=division.name,
                emoji=division.emoji,
                head_office_id=division.head_office_id,
                created_at=division.created_at,
            )
            s.add(row)
            s.commit()
            division.id = row.id
            return division

    def save(self, division: Division) -> None:
        with self.db.session() as s:
            row = s.get(DivisionRow, division.id)
            if row is None:
                return
            row.name, row.emoji, row.head_office_id = division.name, division.emoji, division.head_office_id
            s.add(row)
            s.commit()

    def delete(self, division_id: int) -> None:
        """One transaction: the offices leave the division and the division goes."""
        with self.db.session() as s:
            s.exec(update(OfficeRow).where(col(OfficeRow.division_id) == division_id).values(division_id=None))  # type: ignore[call-overload]
            row = s.get(DivisionRow, division_id)
            if row:
                s.delete(row)
            s.commit()
