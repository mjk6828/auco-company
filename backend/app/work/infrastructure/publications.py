"""PublicationRepository adapter: 📤 every try at publishing a run, in SQLite (rows are only added)."""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Optional

from sqlmodel import Field, SQLModel, col, delete, select

from ...shared.domain import utcnow
from ...shared.infrastructure.db import Database
from ..domain.publication import Publication, PublishStatus

log = logging.getLogger(__name__)


class PublicationRow(SQLModel, table=True):
    __tablename__ = "publication"

    id: Optional[int] = Field(default=None, primary_key=True)
    office_id: int = Field(index=True)
    workflow_id: Optional[int] = Field(default=None, index=True)
    run_id: int = Field(index=True)
    kind: str
    repo: str
    branch: str
    title: str
    status: str
    url: Optional[str] = None
    reason: str = ""
    auto: bool = False
    created_at: datetime = Field(default_factory=utcnow)


def _publication(r: PublicationRow) -> Optional[Publication]:
    try:
        status = PublishStatus(r.status)
    except ValueError:  # from a newer version
        log.warning("publication %s has an unknown status: skipped", r.id)
        return None
    return Publication(
        office_id=r.office_id,
        workflow_id=r.workflow_id,
        run_id=r.run_id,
        kind=r.kind,
        repo=r.repo,
        branch=r.branch,
        title=r.title,
        status=status,
        url=r.url,
        reason=r.reason,
        auto=r.auto,
        id=r.id,
        created_at=r.created_at,
    )


class SqlPublicationRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def add(self, p: Publication) -> Publication:
        with self.db.session() as s:
            row = PublicationRow(
                office_id=p.office_id,
                workflow_id=p.workflow_id,
                run_id=p.run_id,
                kind=p.kind,
                repo=p.repo,
                branch=p.branch,
                title=p.title,
                status=p.status.value,
                url=p.url,
                reason=p.reason,
                auto=p.auto,
                created_at=p.created_at,
            )
            s.add(row)
            s.commit()
            p.id = row.id
            return p

    def list_by_run(self, run_id: int) -> list[Publication]:
        with self.db.session() as s:
            q = select(PublicationRow).where(PublicationRow.run_id == run_id).order_by(col(PublicationRow.id))
            return [p for r in s.exec(q).all() if (p := _publication(r)) is not None]

    def list_by_workflow(self, workflow_id: int, limit: int) -> list[Publication]:
        with self.db.session() as s:
            q = (
                select(PublicationRow)
                .where(PublicationRow.workflow_id == workflow_id)
                .order_by(col(PublicationRow.id).desc())
                .limit(limit)
            )
            return [p for r in s.exec(q).all() if (p := _publication(r)) is not None]

    def delete_by_office(self, office_id: int) -> None:
        with self.db.session() as s:
            s.exec(delete(PublicationRow).where(col(PublicationRow.office_id) == office_id))  # type: ignore[call-overload]
            s.commit()
