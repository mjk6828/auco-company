from __future__ import annotations

import json
from datetime import datetime
from typing import Optional

from sqlalchemy import Index, text
from sqlalchemy.exc import IntegrityError
from sqlmodel import Field, SQLModel, select

from ...shared.domain import Conflict, utcnow
from ...shared.infrastructure.db import Database
from ..domain.employee import AvatarLook, Employee, PermissionMode, Status
from ..domain.role_card import RoleCard


class EmployeeRow(SQLModel, table=True):
    __tablename__ = "employee"
    __table_args__ = (Index("ix_one_lead_per_office", "office_id", unique=True, sqlite_where=text("is_lead")),)

    id: Optional[int] = Field(default=None, primary_key=True)
    office_id: int = Field(index=True)
    name: str
    role: str
    persona: str = ""
    model: str = "sonnet"
    permission_mode: str = "acceptEdits"
    skin: str = "#FFD9B8"
    hair: str = "#5B3A29"
    hair_style: int = 0
    shirt: str = "#7CC6FE"
    desk: int = 0
    routine: str = ""
    role_emoji: str = "🧑‍💼"
    allowed_tools: str = "[]"  # JSON list of permission rules
    skills: str = "[]"  # JSON list of skill library ids
    is_lead: bool = False
    status: str = "idle"
    session_id: Optional[str] = None
    created_at: datetime = Field(default_factory=utcnow)


def _rules(raw: str) -> list[str]:
    try:
        value = json.loads(raw or "[]")
    except json.JSONDecodeError:
        return []
    return [r for r in value if isinstance(r, str)] if isinstance(value, list) else []


def _ids(raw: str) -> list[int]:
    try:
        value = json.loads(raw or "[]")
    except json.JSONDecodeError:
        return []
    return [i for i in value if isinstance(i, int) and not isinstance(i, bool)] if isinstance(value, list) else []


def _to_domain(r: EmployeeRow) -> Employee:
    return Employee(
        id=r.id,
        office_id=r.office_id,
        name=r.name,
        role=r.role,
        persona=r.persona,
        model=r.model,
        permission_mode=PermissionMode(r.permission_mode),
        look=AvatarLook(r.skin, r.hair, r.hair_style, r.shirt),
        desk=r.desk,
        routine=r.routine,
        role_emoji=r.role_emoji,
        allowed_tools=_rules(r.allowed_tools),
        skills=_ids(r.skills),
        is_lead=r.is_lead,
        status=Status(r.status),
        session_id=r.session_id,
        created_at=r.created_at,
    )


def _write(r: EmployeeRow, e: Employee) -> None:
    r.office_id, r.name, r.role, r.persona, r.model = e.office_id, e.name, e.role, e.persona, e.model
    r.permission_mode = e.permission_mode.value
    r.skin, r.hair, r.hair_style, r.shirt = e.look.skin, e.look.hair, e.look.hair_style, e.look.shirt
    r.desk, r.routine, r.status, r.session_id = e.desk, e.routine, e.status.value, e.session_id
    r.role_emoji = e.role_emoji
    r.allowed_tools = json.dumps(e.allowed_tools, ensure_ascii=False)
    r.skills = json.dumps(e.skills)
    r.is_lead = e.is_lead


class SqlEmployeeRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def get(self, employee_id: int) -> Optional[Employee]:
        with self.db.session() as s:
            r = s.get(EmployeeRow, employee_id)
            return _to_domain(r) if r else None

    def list_by_office(self, office_id: int) -> list[Employee]:
        with self.db.session() as s:
            q = select(EmployeeRow).where(EmployeeRow.office_id == office_id).order_by(EmployeeRow.desk)
            return [_to_domain(r) for r in s.exec(q).all()]

    def list_all(self) -> list[Employee]:
        with self.db.session() as s:
            return [_to_domain(r) for r in s.exec(select(EmployeeRow)).all()]

    def add(self, employee: Employee) -> Employee:
        with self.db.session() as s:
            r = EmployeeRow(
                name=employee.name, role=employee.role, office_id=employee.office_id, created_at=employee.created_at
            )
            _write(r, employee)
            s.add(r)
            s.commit()
            employee.id = r.id
            return employee

    def save(self, employee: Employee) -> None:
        with self.db.session() as s:
            r = s.get(EmployeeRow, employee.id)
            if r is None:
                return
            _write(r, employee)
            s.add(r)
            s.commit()

    def delete(self, employee_id: int) -> None:
        with self.db.session() as s:
            r = s.get(EmployeeRow, employee_id)
            if r:
                s.delete(r)
                s.commit()


class RoleCardRow(SQLModel, table=True):
    __tablename__ = "role_card"
    __table_args__ = {"sqlite_autoincrement": True}  # a removed card's number is never handed out again

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(unique=True)
    emoji: str = "🧑‍💼"
    persona: str = ""
    routine: str = ""
    skills: str = "[]"  # JSON list of recommended skill library ids
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


def _card(r: RoleCardRow) -> RoleCard:
    return RoleCard(
        id=r.id,
        name=r.name,
        emoji=r.emoji,
        persona=r.persona,
        routine=r.routine,
        skills=_ids(r.skills),
        created_at=r.created_at,
        updated_at=r.updated_at,
    )


def _write_card(r: RoleCardRow, c: RoleCard) -> None:
    r.name, r.emoji, r.persona, r.routine = c.name, c.emoji, c.persona, c.routine
    r.skills = json.dumps(c.skills)
    r.updated_at = c.updated_at


def _commit_card(s, card: RoleCard) -> None:  # type: ignore[no-untyped-def]
    try:
        s.commit()
    except IntegrityError:  # the name was taken between the check and the write
        s.rollback()
        raise Conflict(f"'{card.name}' 직무가 이미 있어요.") from None


class SqlRoleCardRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def get(self, card_id: int) -> Optional[RoleCard]:
        with self.db.session() as s:
            r = s.get(RoleCardRow, card_id)
            return _card(r) if r else None

    def list_all(self) -> list[RoleCard]:
        with self.db.session() as s:
            return [_card(r) for r in s.exec(select(RoleCardRow).order_by(RoleCardRow.id)).all()]

    def add(self, card: RoleCard) -> RoleCard:
        with self.db.session() as s:
            r = RoleCardRow(name=card.name, created_at=card.created_at)
            _write_card(r, card)
            s.add(r)
            _commit_card(s, card)
            card.id = r.id
            return card

    def save(self, card: RoleCard) -> None:
        with self.db.session() as s:
            r = s.get(RoleCardRow, card.id)
            if r is None:
                return
            _write_card(r, card)
            s.add(r)
            _commit_card(s, card)

    def delete(self, card_id: int) -> None:
        with self.db.session() as s:
            r = s.get(RoleCardRow, card_id)
            if r:
                s.delete(r)
                s.commit()
