"""🏢 division issues: division_issue and division_note; issue.parent_id/part_index/handoff (a team's share of a
division issue), task.division_issue_id (the head's and the leads' turns).

Existing issues are nobody's share (no parent, no handoff); existing tasks belong to no division issue.

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-19

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import sqlmodel  # noqa: F401  (autogenerate may emit sqlmodel types)


# revision identifiers, used by Alembic.
revision: str = '0014'
down_revision: Union[str, Sequence[str], None] = '0013'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('division_issue',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('division_id', sa.Integer(), nullable=False),
    sa.Column('title', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('body', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('priority', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('status', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('office_ids', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('head_id', sa.Integer(), nullable=True),
    sa.Column('head_office_id', sa.Integer(), nullable=True),
    sa.Column('meetings', sa.Integer(), nullable=False),
    sa.Column('collects', sa.Integer(), nullable=False),
    sa.Column('split', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('part_issues', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('skipped', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('forced', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('report', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('notes', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('failure', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('failed_in', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('created_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.Column('updated_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.PrimaryKeyConstraint('id'),
    sqlite_autoincrement=True,
    )
    with op.batch_alter_table('division_issue', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_division_issue_division_id'), ['division_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_division_issue_status'), ['status'], unique=False)

    op.create_table('division_note',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('division_issue_id', sa.Integer(), nullable=False),
    sa.Column('meeting', sa.Integer(), nullable=False),
    sa.Column('speaker_id', sa.Integer(), nullable=False),
    sa.Column('office_id', sa.Integer(), nullable=False),
    sa.Column('kind', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('text', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('created_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('division_note', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_division_note_division_issue_id'), ['division_issue_id'], unique=False)

    with op.batch_alter_table('issue', schema=None) as batch_op:
        batch_op.add_column(sa.Column('parent_id', sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column('part_index', sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column('handoff', sqlmodel.sql.sqltypes.AutoString(), server_default='[]', nullable=False))
        batch_op.create_index(batch_op.f('ix_issue_parent_id'), ['parent_id'], unique=False)

    with op.batch_alter_table('task', schema=None) as batch_op:
        batch_op.add_column(sa.Column('division_issue_id', sa.Integer(), nullable=True))
        batch_op.create_index(batch_op.f('ix_task_division_issue_id'), ['division_issue_id'], unique=False)



def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('task', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_task_division_issue_id'))
        batch_op.drop_column('division_issue_id')

    with op.batch_alter_table('issue', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_issue_parent_id'))
        batch_op.drop_column('handoff')
        batch_op.drop_column('part_index')
        batch_op.drop_column('parent_id')

    with op.batch_alter_table('division_note', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_division_note_division_issue_id'))

    op.drop_table('division_note')
    with op.batch_alter_table('division_issue', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_division_issue_status'))
        batch_op.drop_index(batch_op.f('ix_division_issue_division_id'))

    op.drop_table('division_issue')
