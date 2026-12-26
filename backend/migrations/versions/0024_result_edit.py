"""✏️ 글 고치기: result_edit (the owner's version of a finished run's 결과물).

Revision ID: 0024
Revises: 0023
Create Date: 2026-12-26 15:30:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import sqlmodel


revision: str = '0024'
down_revision: Union[str, Sequence[str], None] = '0023'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        'result_edit',
        sa.Column('run_id', sa.Integer(), autoincrement=False, nullable=False),
        sa.Column('office_id', sa.Integer(), nullable=False),
        sa.Column('text', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
        sa.Column('edited_at', sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint('run_id'),
    )
    with op.batch_alter_table('result_edit', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_result_edit_office_id'), ['office_id'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('result_edit', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_result_edit_office_id'))
    op.drop_table('result_edit')
