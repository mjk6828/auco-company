"""WorkflowRepository and RunRepository adapters: 🧩 workflows and their runs in SQLite (pictures as JSON)."""

from __future__ import annotations

import json
import logging
from collections.abc import Callable, Sequence
from datetime import datetime
from typing import Any, Optional, TypeVar

from sqlmodel import Field, SQLModel, col, delete, select, update

from ...shared.domain import Invalid, utcnow
from ...shared.infrastructure.db import Database
from ..domain import grants as step_grants
from ..domain.schedule import Schedule, checked
from ..domain.workflow import PUBLISH_STAGES, RESULT_FORMATS, Edge, FieldHint, Node, PublishTarget, Workflow
from ..domain.workflow_run import NodeState, Pick, Rating, RunStatus, WorkflowRun

log = logging.getLogger(__name__)


class WorkflowRow(SQLModel, table=True):
    __tablename__ = "workflow"

    id: Optional[int] = Field(default=None, primary_key=True)
    office_id: int = Field(index=True)
    title: str
    nodes: str = "[]"  # JSON list of {"id", "employee_id", "prompt", "confirm", "x", "y"} (+ 🔑 "grants")
    edges: str = "[]"  # JSON list of {"source", "target"} (+ "when", "otherwise", "again" on a 🔀 arrow)
    version: int = 1
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)
    about: str = Field(default="", sa_column_kwargs={"server_default": ""})
    fields: str = Field(default="{}", sa_column_kwargs={"server_default": "{}"})  # JSON {blank: {hint, example}}
    deliverable: Optional[str] = None
    publish_stage: str = Field(default="ready", sa_column_kwargs={"server_default": "ready"})
    publish_to: Optional[str] = None  # 📤 JSON {"kind", "branch_blank"}
    auto_off_reason: str = Field(default="", sa_column_kwargs={"server_default": ""})
    auto_since: Optional[datetime] = None
    result_format: str = Field(default="plain", sa_column_kwargs={"server_default": "plain"})


class WorkflowRunRow(SQLModel, table=True):
    __tablename__ = "workflow_run"

    id: Optional[int] = Field(default=None, primary_key=True)
    office_id: int = Field(index=True)
    workflow_id: Optional[int] = Field(default=None, index=True)
    title: str
    nodes: str = "[]"
    edges: str = "[]"
    inputs: str = "{}"  # JSON {blank name: value}
    states: str = "{}"  # JSON {node id: state}
    status: str = Field(default="running", index=True)
    failure: Optional[str] = None
    schedule_id: Optional[int] = None
    version: int = 1
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)
    deliverable: Optional[str] = None
    rating: Optional[str] = None
    rounds: str = Field(default="{}", sa_column_kwargs={"server_default": "{}"})  # JSON {"a>b": times ↩ taken}
    choices: str = Field(default="[]", sa_column_kwargs={"server_default": "[]"})  # JSON list of 🔀 picks
    picks: str = Field(default="{}", sa_column_kwargs={"server_default": "{}"})  # JSON {step: 🙋 Pick}
    again_of: Optional[int] = Field(default=None, index=True)  # 🙋 the run whose research this one goes on from


class ScheduleRow(SQLModel, table=True):
    __tablename__ = "workflow_schedule"

    id: Optional[int] = Field(default=None, primary_key=True)
    office_id: int = Field(index=True)
    workflow_id: int = Field(index=True)
    days: str = "[]"  # JSON list of weekdays, 0 = Monday
    at: str  # "HH:MM", local time
    inputs: str = "{}"  # JSON {blank name: value}
    enabled: bool = True
    next_at: Optional[datetime] = Field(default=None, index=True)
    last_at: Optional[datetime] = None
    last_run_id: Optional[int] = None
    last_note: Optional[str] = None
    version: int = 1
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


# ---------- JSON ----------


def _nodes_json(nodes: tuple[Node, ...]) -> str:
    out = []
    for n in nodes:
        d: dict[str, Any] = {
            "id": n.id,
            "employee_id": n.employee_id,
            "prompt": n.prompt,
            "confirm": n.confirm,
            "x": n.x,
            "y": n.y,
        }
        if n.grants:
            d["grants"] = list(n.grants)
        if n.choose:
            d["choose"] = True
        if n.auto_pick:
            d["auto_pick"] = True
        out.append(d)
    return json.dumps(out, ensure_ascii=False)


def _edges_json(edges: tuple[Edge, ...]) -> str:
    out = []
    for e in edges:
        d: dict[str, Any] = {"source": e.source, "target": e.target}
        if e.when:
            d["when"] = e.when
        if e.otherwise:
            d["otherwise"] = True
        if e.again:
            d["again"] = True
        out.append(d)
    return json.dumps(out, ensure_ascii=False)


def _nodes(raw: str) -> tuple[Node, ...]:
    """Stored nodes were checked when saved; read them back as they are."""
    out = []
    for n in json.loads(raw):
        who = n["employee_id"]
        out.append(
            Node(
                str(n["id"]),
                None if who is None else int(who),
                str(n["prompt"]),
                bool(n["confirm"]),
                int(n["x"]),
                int(n["y"]),
                _grants(n.get("grants")),
                n.get("choose") is True,
                n.get("choose") is True and n.get("auto_pick") is True,
            )
        )
    return tuple(out)


def _grants(raw: Any) -> tuple[str, ...]:
    """🔑 a step's grants: they become claude rules, so one the app no longer knows (a bundle taken out) is dropped
    instead of passed on."""
    out: list[str] = []
    for g in raw if isinstance(raw, list) else []:
        try:
            out.append(step_grants.check(g))
        except Invalid:
            log.warning("dropped an unknown step grant %r", g)
    return tuple(dict.fromkeys(out))[: step_grants.MAX_GRANTS]


def _edges(raw: str, nodes: tuple[Node, ...]) -> tuple[Edge, ...]:
    ids = {n.id for n in nodes}
    edges = tuple(
        Edge(
            str(e["source"]),
            str(e["target"]),
            str(e.get("when") or ""),
            e.get("otherwise") is True,
            e.get("again") is True,
        )
        for e in json.loads(raw)
    )
    if any(e.source not in ids or e.target not in ids for e in edges):
        raise ValueError("an arrow to a missing node")
    return edges


def _fields(raw: str) -> dict[str, FieldHint]:
    """Guides are only looks: one we can't read is left out, the recipe still opens."""
    try:
        data = json.loads(raw or "{}")
    except ValueError:
        return {}
    if not isinstance(data, dict):
        return {}
    return {
        str(k): FieldHint(str(v.get("hint") or ""), str(v.get("example") or ""), v.get("long") is True)
        for k, v in data.items()
        if isinstance(v, dict)
    }


def _rating(raw: Optional[str]) -> Optional[Rating]:
    try:
        return Rating(raw) if raw else None
    except ValueError:  # from a newer version: the run still shows, without its rating
        return None


def _rounds(raw: Optional[str]) -> dict[str, int]:
    try:
        data = json.loads(raw or "{}")
    except ValueError:
        return {}
    return {str(k): v for k, v in data.items() if type(v) is int} if isinstance(data, dict) else {}


def _choices(raw: Optional[str]) -> list[dict[str, Any]]:
    """🔀 a record only: one we can't read is left out, the run still opens."""
    try:
        data = json.loads(raw or "[]")
    except ValueError:
        return []
    return [c for c in data if isinstance(c, dict) and isinstance(c.get("node"), str)] if isinstance(data, list) else []


def _picks(raw: Optional[str]) -> dict[str, Pick]:
    try:
        data = json.loads(raw or "{}")
        return {
            str(k): Pick(str(v["text"]), str(v["name"]), v.get("own") is True, v.get("by_app") is True)
            for k, v in data.items()
        }
    except (ValueError, KeyError, TypeError, AttributeError):
        return {}


def _fields_json(fields: dict[str, FieldHint]) -> str:
    data = {k: {"hint": v.hint, "example": v.example, **({"long": True} if v.long else {})} for k, v in fields.items()}
    return json.dumps(data, ensure_ascii=False)


def _target(raw: Optional[str]) -> Optional[PublishTarget]:
    """📤 an unreadable target (bad JSON, a kind from a newer version) reads as none: the recipe stays 발행 직전까지."""
    if not raw:
        return None
    try:
        d = json.loads(raw)
        return PublishTarget.of(d.get("kind"), d.get("branch_blank")) if isinstance(d, dict) else None
    except (ValueError, RecursionError, Invalid):
        return None


def _workflow(r: WorkflowRow) -> Workflow:
    nodes = _nodes(r.nodes)
    ids = {n.id for n in nodes}
    target = _target(r.publish_to)
    stage = r.publish_stage if r.publish_stage in PUBLISH_STAGES and target is not None else "ready"
    return Workflow(
        about=r.about or "",
        fields=_fields(r.fields),
        deliverable=r.deliverable if r.deliverable in ids else None,
        publish_stage=stage,
        publish_to=target,
        auto_off_reason=r.auto_off_reason or "",
        auto_since=r.auto_since if stage == "auto" else None,
        result_format=r.result_format if r.result_format in RESULT_FORMATS else "plain",
        id=r.id,
        office_id=r.office_id,
        title=r.title,
        nodes=nodes,
        edges=_edges(r.edges, nodes),
        version=r.version,
        created_at=r.created_at,
        updated_at=r.updated_at,
    )


def _run(r: WorkflowRunRow) -> WorkflowRun:
    nodes = _nodes(r.nodes)
    states = {str(k): NodeState(v) for k, v in json.loads(r.states).items()}
    if set(states) != {n.id for n in nodes}:
        raise ValueError("node states don't match the nodes")
    inputs = json.loads(r.inputs)
    if not isinstance(inputs, dict):
        raise ValueError("inputs")
    return WorkflowRun(
        id=r.id,
        office_id=r.office_id,
        workflow_id=r.workflow_id,
        title=r.title,
        nodes=nodes,
        edges=_edges(r.edges, nodes),
        inputs={str(k): str(v) for k, v in inputs.items()},
        states=states,
        status=RunStatus(r.status),
        failure=r.failure,
        schedule_id=r.schedule_id,
        deliverable=r.deliverable,
        rating=_rating(r.rating),
        rounds=_rounds(r.rounds),
        choices=_choices(r.choices),
        picked=_picks(r.picks),
        again_of=r.again_of,
        version=r.version,
        created_at=r.created_at,
        updated_at=r.updated_at,
    )


def _schedule(r: ScheduleRow) -> Schedule:
    raw = json.loads(r.days)
    inputs = json.loads(r.inputs)
    if not isinstance(raw, list):
        raise ValueError("days")
    days, at = checked(raw, r.at)  # an unusable time would be due on every tick
    if not isinstance(inputs, dict):
        raise ValueError("inputs")
    return Schedule(
        id=r.id,
        office_id=r.office_id,
        workflow_id=r.workflow_id,
        days=days,
        at=at,
        inputs={str(k): str(v) for k, v in inputs.items()},
        enabled=r.enabled,
        next_at=r.next_at,
        last_at=r.last_at,
        last_run_id=r.last_run_id,
        last_note=r.last_note,
        version=r.version,
        created_at=r.created_at,
        updated_at=r.updated_at,
    )


Row = TypeVar("Row", WorkflowRow, WorkflowRunRow, ScheduleRow)
Out = TypeVar("Out")


def _readable(rows: Sequence[Row], read: Callable[[Row], Out]) -> list[Out]:
    """A row we can't read (hand-edited, from a newer version) is skipped, not a 500 for the whole list."""
    out = []
    for r in rows:
        try:
            out.append(read(r))
        except (ValueError, KeyError, TypeError, AttributeError):
            log.warning("%s %s is an unreadable row: skipped", type(r).__name__, r.id)
    return out


def _write_workflow(r: WorkflowRow, w: Workflow) -> None:
    r.office_id, r.title, r.version = w.office_id, w.title, w.version
    r.nodes, r.edges = _nodes_json(w.nodes), _edges_json(w.edges)
    r.created_at, r.updated_at = w.created_at, w.updated_at
    r.about, r.fields, r.deliverable, r.publish_stage = w.about, _fields_json(w.fields), w.deliverable, w.publish_stage
    t = w.publish_to
    r.publish_to = json.dumps({"kind": t.kind, "branch_blank": t.branch_blank}, ensure_ascii=False) if t else None
    r.auto_off_reason, r.auto_since = w.auto_off_reason, w.auto_since
    r.result_format = w.result_format


def _write_run(r: WorkflowRunRow, x: WorkflowRun) -> None:
    r.office_id, r.workflow_id, r.title, r.version = x.office_id, x.workflow_id, x.title, x.version
    r.nodes, r.edges = _nodes_json(x.nodes), _edges_json(x.edges)
    r.inputs = json.dumps(x.inputs, ensure_ascii=False)
    r.states = json.dumps({k: v.value for k, v in x.states.items()})
    r.status, r.failure, r.schedule_id = x.status.value, x.failure, x.schedule_id
    r.deliverable, r.rating = x.deliverable, x.rating.value if x.rating else None
    r.rounds, r.choices = json.dumps(x.rounds), json.dumps(x.choices, ensure_ascii=False)
    r.picks = json.dumps(
        {k: {"text": p.text, "name": p.name, "own": p.own, "by_app": p.by_app} for k, p in x.picked.items()},
        ensure_ascii=False,
    )
    r.again_of = x.again_of
    r.created_at, r.updated_at = x.created_at, x.updated_at


def _write_schedule(r: ScheduleRow, x: Schedule) -> None:
    r.office_id, r.workflow_id, r.at, r.enabled, r.version = x.office_id, x.workflow_id, x.at, x.enabled, x.version
    r.days, r.inputs = json.dumps(sorted(x.days)), json.dumps(x.inputs, ensure_ascii=False)
    r.next_at, r.last_at, r.last_run_id, r.last_note = x.next_at, x.last_at, x.last_run_id, x.last_note
    r.created_at, r.updated_at = x.created_at, x.updated_at


def _first(found: list[Any]) -> Any:
    return found[0] if found else None


def _save(db: Database, table: type[Row], row_id: Optional[int], row: Row, expect: Optional[int]) -> bool:
    """One UPDATE: with `expect`, only where the stored version is still that one (the check and the write can't
    be split, whoever else writes)."""
    values = row.model_dump(exclude={"id"})
    q = update(table).where(col(table.id) == row_id)
    if expect is not None:
        q = q.where(col(table.version) == expect)
    with db.session() as s:
        done = s.exec(q.values(**values))  # type: ignore[call-overload]
        s.commit()
        return bool(done.rowcount)


# ---------- repositories ----------


class SqlWorkflowRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def add(self, workflow: Workflow) -> Workflow:
        with self.db.session() as s:
            row = WorkflowRow(office_id=workflow.office_id, title=workflow.title)
            _write_workflow(row, workflow)
            s.add(row)
            s.commit()
            workflow.id = row.id
            return workflow

    def get(self, workflow_id: int) -> Optional[Workflow]:
        with self.db.session() as s:
            row = s.get(WorkflowRow, workflow_id)
            return _first(_readable([row], _workflow)) if row else None

    def save(self, workflow: Workflow, expect: Optional[int] = None) -> bool:
        row = WorkflowRow(office_id=workflow.office_id, title=workflow.title)
        _write_workflow(row, workflow)
        return _save(self.db, WorkflowRow, workflow.id, row, expect)

    def list_by_office(self, office_id: int) -> list[Workflow]:
        with self.db.session() as s:
            q = select(WorkflowRow).where(WorkflowRow.office_id == office_id).order_by(col(WorkflowRow.id))
            return _readable(s.exec(q).all(), _workflow)

    def delete(self, workflow_id: int) -> None:
        with self.db.session() as s:
            s.exec(delete(WorkflowRow).where(col(WorkflowRow.id) == workflow_id))  # type: ignore[call-overload]
            s.commit()

    def delete_by_office(self, office_id: int) -> None:
        with self.db.session() as s:
            s.exec(delete(WorkflowRow).where(col(WorkflowRow.office_id) == office_id))  # type: ignore[call-overload]
            s.commit()


class SqlRunRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def add(self, run: WorkflowRun) -> WorkflowRun:
        with self.db.session() as s:
            row = WorkflowRunRow(office_id=run.office_id, title=run.title)
            _write_run(row, run)
            s.add(row)
            s.commit()
            run.id = row.id
            return run

    def get(self, run_id: int) -> Optional[WorkflowRun]:
        with self.db.session() as s:
            row = s.get(WorkflowRunRow, run_id)
            return _first(_readable([row], _run)) if row else None

    def save(self, run: WorkflowRun, expect: Optional[int] = None) -> bool:
        row = WorkflowRunRow(office_id=run.office_id, title=run.title)
        _write_run(row, run)
        return _save(self.db, WorkflowRunRow, run.id, row, expect)

    def list_by_office(self, office_id: int, limit: int) -> list[WorkflowRun]:
        with self.db.session() as s:
            q = (
                select(WorkflowRunRow)
                .where(WorkflowRunRow.office_id == office_id)
                .order_by(col(WorkflowRunRow.id).desc())
                .limit(limit)
            )
            return _readable(s.exec(q).all(), _run)

    def list_by_workflow(self, workflow_id: int, limit: int, whole: bool = False) -> list[WorkflowRun]:
        with self.db.session() as s:
            q = select(WorkflowRunRow).where(WorkflowRunRow.workflow_id == workflow_id)
            if whole:
                q = q.where(col(WorkflowRunRow.again_of).is_(None))
            return _readable(s.exec(q.order_by(col(WorkflowRunRow.id).desc()).limit(limit)).all(), _run)

    def list_done(self, office_id: int, before: Optional[int], limit: int) -> list[WorkflowRun]:
        with self.db.session() as s:
            q = select(WorkflowRunRow).where(
                WorkflowRunRow.office_id == office_id, WorkflowRunRow.status == RunStatus.DONE.value
            )
            if before is not None:
                q = q.where(col(WorkflowRunRow.id) < before)
            return _readable(s.exec(q.order_by(col(WorkflowRunRow.id).desc()).limit(limit)).all(), _run)

    def list_by_status(self, *status: RunStatus) -> list[WorkflowRun]:
        with self.db.session() as s:
            q = select(WorkflowRunRow).where(col(WorkflowRunRow.status).in_([x.value for x in status]))
            return _readable(s.exec(q).all(), _run)

    def list_again(self, run_id: int) -> list[WorkflowRun]:
        with self.db.session() as s:
            q = select(WorkflowRunRow).where(WorkflowRunRow.again_of == run_id).order_by(col(WorkflowRunRow.id))
            return _readable(s.exec(q).all(), _run)

    def forget_workflow(self, workflow_id: int) -> None:
        with self.db.session() as s:
            s.exec(
                update(WorkflowRunRow)  # type: ignore[call-overload]
                .where(col(WorkflowRunRow.workflow_id) == workflow_id)
                .values(workflow_id=None)
            )
            s.commit()

    def delete_by_office(self, office_id: int) -> None:
        with self.db.session() as s:
            s.exec(delete(WorkflowRunRow).where(col(WorkflowRunRow.office_id) == office_id))  # type: ignore[call-overload]
            s.commit()

    def list_unfinished(self, workflow_id: int) -> list[WorkflowRun]:
        live = [RunStatus.RUNNING.value, RunStatus.WAITING.value, RunStatus.FAILED.value]
        with self.db.session() as s:
            q = select(WorkflowRunRow).where(
                WorkflowRunRow.workflow_id == workflow_id, col(WorkflowRunRow.status).in_(live)
            )
            return _readable(s.exec(q).all(), _run)

    def count_unfinished(self, workflow_id: int) -> int:
        live = [RunStatus.RUNNING.value, RunStatus.WAITING.value, RunStatus.FAILED.value]
        with self.db.session() as s:
            q = select(WorkflowRunRow.id).where(
                WorkflowRunRow.workflow_id == workflow_id, col(WorkflowRunRow.status).in_(live)
            )
            return len(s.exec(q).all())

    def unfinished(self, workflow_id: int) -> bool:
        live = [RunStatus.RUNNING.value, RunStatus.WAITING.value, RunStatus.FAILED.value]
        with self.db.session() as s:
            q = select(WorkflowRunRow.id).where(
                WorkflowRunRow.workflow_id == workflow_id, col(WorkflowRunRow.status).in_(live)
            )
            return s.exec(q.limit(1)).first() is not None


class SqlScheduleRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    def add(self, schedule: Schedule) -> Schedule:
        with self.db.session() as s:
            row = ScheduleRow(office_id=schedule.office_id, workflow_id=schedule.workflow_id, at=schedule.at)
            _write_schedule(row, schedule)
            s.add(row)
            s.commit()
            schedule.id = row.id
            return schedule

    def get(self, schedule_id: int) -> Optional[Schedule]:
        with self.db.session() as s:
            row = s.get(ScheduleRow, schedule_id)
            return _first(_readable([row], _schedule)) if row else None

    def save(self, schedule: Schedule, expect: Optional[int] = None) -> bool:
        row = ScheduleRow(office_id=schedule.office_id, workflow_id=schedule.workflow_id, at=schedule.at)
        _write_schedule(row, schedule)
        return _save(self.db, ScheduleRow, schedule.id, row, expect)

    def _list(self, *where: Any) -> list[Schedule]:
        with self.db.session() as s:
            return _readable(s.exec(select(ScheduleRow).where(*where).order_by(col(ScheduleRow.id))).all(), _schedule)

    def list_by_office(self, office_id: int) -> list[Schedule]:
        return self._list(ScheduleRow.office_id == office_id)

    def list_by_workflow(self, workflow_id: int) -> list[Schedule]:
        return self._list(ScheduleRow.workflow_id == workflow_id)

    def list_due(self, now: datetime) -> list[Schedule]:
        return self._list(col(ScheduleRow.enabled).is_(True), col(ScheduleRow.next_at) <= now)

    def delete(self, schedule_id: int) -> None:
        with self.db.session() as s:
            s.exec(delete(ScheduleRow).where(col(ScheduleRow.id) == schedule_id))  # type: ignore[call-overload]
            s.commit()

    def delete_by_workflow(self, workflow_id: int) -> None:
        with self.db.session() as s:
            s.exec(delete(ScheduleRow).where(col(ScheduleRow.workflow_id) == workflow_id))  # type: ignore[call-overload]
            s.commit()

    def delete_by_office(self, office_id: int) -> None:
        with self.db.session() as s:
            s.exec(delete(ScheduleRow).where(col(ScheduleRow.office_id) == office_id))  # type: ignore[call-overload]
            s.commit()
