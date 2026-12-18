from __future__ import annotations

import json
from datetime import datetime
from typing import Optional

from sqlmodel import Field, SQLModel, select

from ...shared.domain import utcnow
from ...shared.infrastructure.db import Database
from ..domain.skill import Skill, SkillSource, SkillStatus, SkillVersion, SourceKind


class SkillRow(SQLModel, table=True):
    __tablename__ = "skill"
    __table_args__ = {"sqlite_autoincrement": True}  # a removed skill's number is never handed out again

    id: Optional[int] = Field(default=None, primary_key=True)
    slug: str = Field(unique=True)
    name: str
    description: str = ""
    source_kind: str
    source_location: str
    source_ref: str = ""
    content_hash: str
    has_scripts: bool = False
    stripped_keys: str = "[]"  # JSON list of front matter keys removed on the way in
    status: str = "pending"
    pending_update: str = ""  # JSON of a newer version waiting for review ("" = none)
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


def _keys(raw: str) -> list[str]:
    try:
        value = json.loads(raw or "[]")
    except json.JSONDecodeError:
        return []
    return [k for k in value if isinstance(k, str)] if isinstance(value, list) else []


def _version(raw: str) -> Optional[SkillVersion]:
    try:
        v = json.loads(raw) if raw else None
        if not isinstance(v, dict):
            return None
        return SkillVersion(
            str(v["content_hash"]), str(v["ref"]), str(v["name"]), str(v["description"]),
            bool(v["has_scripts"]), tuple(str(k) for k in v.get("stripped_keys", [])),
        )  # fmt: skip
    except (ValueError, KeyError, TypeError):
        return None


def _version_json(v: Optional[SkillVersion]) -> str:
    if v is None:
        return ""
    return json.dumps(
        {
            "content_hash": v.content_hash, "ref": v.ref, "name": v.name, "description": v.description,
            "has_scripts": v.has_scripts, "stripped_keys": list(v.stripped_keys),
        },
        ensure_ascii=False,
    )  # fmt: skip


def _to_domain(r: SkillRow) -> Skill:
    return Skill(
        id=r.id,
        slug=r.slug,
        name=r.name,
        description=r.description,
        source=SkillSource(SourceKind(r.source_kind), r.source_location, r.source_ref),
        content_hash=r.content_hash,
        has_scripts=r.has_scripts,
        stripped_keys=_keys(r.stripped_keys),
        status=SkillStatus(r.status),
        pending=_version(r.pending_update),
        created_at=r.created_at,
        updated_at=r.updated_at,
    )


def _write(r: SkillRow, s: Skill) -> None:
    r.slug, r.name, r.description = s.slug, s.name, s.description
    r.source_kind, r.source_location, r.source_ref = s.source.kind.value, s.source.location, s.source.ref
    r.content_hash, r.has_scripts, r.status = s.content_hash, s.has_scripts, s.status.value
    r.stripped_keys = json.dumps(s.stripped_keys, ensure_ascii=False)
    r.pending_update = _version_json(s.pending)
    r.updated_at = s.updated_at


class SqlSkillRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def get(self, skill_id: int) -> Optional[Skill]:
        with self.db.session() as s:
            r = s.get(SkillRow, skill_id)
            return _to_domain(r) if r else None

    def list_all(self) -> list[Skill]:
        with self.db.session() as s:
            return [_to_domain(r) for r in s.exec(select(SkillRow).order_by(SkillRow.id)).all()]

    def slugs(self) -> set[str]:
        with self.db.session() as s:
            return set(s.exec(select(SkillRow.slug)).all())

    def find_by_source(self, kind: SourceKind, location: str) -> Optional[Skill]:
        with self.db.session() as s:
            q = select(SkillRow).where(SkillRow.source_kind == kind.value, SkillRow.source_location == location)
            r = s.exec(q).first()
            return _to_domain(r) if r else None

    def add(self, skill: Skill) -> Skill:
        with self.db.session() as s:
            r = SkillRow(
                slug=skill.slug,
                name=skill.name,
                source_kind=skill.source.kind.value,
                source_location=skill.source.location,
                content_hash=skill.content_hash,
                created_at=skill.created_at,
            )
            _write(r, skill)
            s.add(r)
            s.commit()
            skill.id = r.id
            return skill

    def save(self, skill: Skill) -> None:
        with self.db.session() as s:
            r = s.get(SkillRow, skill.id)
            if r is None:
                return
            _write(r, skill)
            s.add(r)
            s.commit()

    def delete(self, skill_id: int) -> None:
        with self.db.session() as s:
            r = s.get(SkillRow, skill_id)
            if r:
                s.delete(r)
                s.commit()
