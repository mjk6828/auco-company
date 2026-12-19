"""🔗 relays become 🧩 workflows: each relay turns into a one-line workflow and one run of it

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-19 16:20:00.000000

"""
import json
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import sqlmodel  # noqa: F401  (autogenerate may emit sqlmodel types)


# revision identifiers, used by Alembic.
revision: str = '0009'
down_revision: Union[str, Sequence[str], None] = '0008'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

MAX_TITLE = 40  # a workflow's title (a relay's could be 80)


def _states(n: int, status: str, at: int, at_done: bool) -> dict[str, str]:
    """Where every node of the run is, from where the relay was. `at_done`: the step it stopped on had finished its
    work (cancelled while waiting for the owner): like a run's cancel, that node is done, not skipped."""
    out = {}
    for i in range(n):
        if status == "done" or i < at:
            state = "done"
        elif i > at:
            state = "skipped" if status == "cancelled" else "pending"
        elif status == "cancelled" and at_done:
            state = "done"
        else:
            state = {"running": "running", "waiting": "waiting", "failed": "failed"}.get(status, "skipped")
        out[f"n{i + 1}"] = state
    return out


def _title(title: str) -> str:
    title = " ".join(title.split()) or "이어 달리기"
    return title if len(title) <= MAX_TITLE else title[: MAX_TITLE - 1] + "…"


def upgrade() -> None:
    """Upgrade schema."""
    conn = op.get_bind()
    relays = conn.execute(
        sa.text(
            "SELECT id, office_id, title, steps, confirm_each, status, at, failure, created_at, updated_at FROM relay"
        )
    ).mappings().all()
    staff: dict[int, set[int]] = {}
    for e in conn.execute(sa.text("SELECT id, office_id FROM employee")).mappings():
        staff.setdefault(e["office_id"], set()).add(e["id"])
    for r in relays:
        try:
            steps = json.loads(r["steps"])
            nodes = [
                {
                    "id": f"n{i + 1}",
                    "employee_id": int(s["employee_id"]),
                    "prompt": str(s["prompt"]),
                    "confirm": bool(r["confirm_each"]),
                    "x": 48 + i * 260,
                    "y": 160,
                }
                for i, s in enumerate(steps)
            ]
        except (ValueError, KeyError, TypeError):
            nodes = []
        if not nodes or not 0 <= r["at"] < len(nodes):
            continue  # unreadable: its work goes below
        edges = [{"source": f"n{i}", "target": f"n{i + 1}"} for i in range(1, len(nodes))]
        nodes_json, edges_json = json.dumps(nodes, ensure_ascii=False), json.dumps(edges)
        # the saved picture forgets who has left (like `Workflow.forget`); the run keeps the record of who did it
        here = staff.get(r["office_id"], set())
        saved = [{**n, "employee_id": n["employee_id"] if n["employee_id"] in here else None} for n in nodes]
        at_done = conn.execute(
            sa.text("SELECT 1 FROM task WHERE relay_id = :r AND relay_step = :at AND status = 'done' LIMIT 1"),
            {"r": r["id"], "at": r["at"]},
        ).first() is not None
        title = _title(r["title"])
        stamp = {"c": r["created_at"], "u": r["updated_at"]}
        workflow_id = conn.execute(
            sa.text(
                "INSERT INTO workflow (office_id, title, nodes, edges, version, created_at, updated_at)"
                " VALUES (:o, :t, :n, :e, 1, :c, :u)"
            ),
            {"o": r["office_id"], "t": title, "n": json.dumps(saved, ensure_ascii=False), "e": edges_json, **stamp},
        ).lastrowid
        run_id = conn.execute(
            sa.text(
                "INSERT INTO workflow_run (office_id, workflow_id, title, nodes, edges, inputs, states, status,"
                " failure, version, created_at, updated_at)"
                " VALUES (:o, :w, :t, :n, :e, '{}', :s, :st, :f, 1, :c, :u)"
            ),
            {
                "o": r["office_id"],
                "w": workflow_id,
                "t": title,
                "n": nodes_json,
                "e": edges_json,
                "s": json.dumps(_states(len(nodes), r["status"], r["at"], at_done)),
                "st": r["status"],
                "f": r["failure"],
                **stamp,
            },
        ).lastrowid
        conn.execute(
            sa.text(
                # a step becomes a node's work; the lead's final report (no step) stays a report of the run
                "UPDATE task SET run_id = :run, relay_id = NULL,"
                " kind = CASE WHEN relay_step IS NULL THEN kind ELSE 'workflow' END,"
                " node_id = CASE WHEN relay_step IS NULL THEN NULL ELSE 'n' || (relay_step + 1) END"
                " WHERE relay_id = :relay"
            ),
            {"run": run_id, "relay": r["id"]},
        )
    # what is left (a relay we couldn't read, or relay work without its relay: no kind reads it now) goes, with its
    # diary and approvals
    left = "SELECT id FROM task WHERE relay_id IS NOT NULL OR kind = 'relay'"
    op.execute(f"DELETE FROM approval WHERE task_id IN ({left})")
    op.execute(f"DELETE FROM taskevent WHERE task_id IN ({left})")
    op.execute("DELETE FROM task WHERE relay_id IS NOT NULL OR kind = 'relay'")

    with op.batch_alter_table('task', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_task_relay_id'))
        batch_op.drop_column('relay_step')
        batch_op.drop_column('relay_id')

    with op.batch_alter_table('relay', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_relay_status'))
        batch_op.drop_index(batch_op.f('ix_relay_office_id'))

    op.drop_table('relay')


def downgrade() -> None:
    """Downgrade schema."""
    # 0008 reads workflows and runs as they are: the converted relays stay workflows (no relay comes back)
    op.create_table('relay',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('office_id', sa.Integer(), nullable=False),
    sa.Column('title', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('steps', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('confirm_each', sa.Boolean(), nullable=False),
    sa.Column('status', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('at', sa.Integer(), nullable=False),
    sa.Column('failure', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('created_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.Column('updated_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('relay', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_relay_office_id'), ['office_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_relay_status'), ['status'], unique=False)

    with op.batch_alter_table('task', schema=None) as batch_op:
        batch_op.add_column(sa.Column('relay_id', sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column('relay_step', sa.Integer(), nullable=True))
        batch_op.create_index(batch_op.f('ix_task_relay_id'), ['relay_id'], unique=False)
