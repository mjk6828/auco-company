"""🙋 다른 후보로 또 하기: workflow_run.again_of (the run whose earlier steps' results this one took over).

Revision ID: 0023
Revises: 0022
Create Date: 2026-12-26 12:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0023'
down_revision: Union[str, Sequence[str], None] = '0022'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('workflow_run', schema=None) as batch_op:
        batch_op.add_column(sa.Column('again_of', sa.Integer(), nullable=True))
        batch_op.create_index(batch_op.f('ix_workflow_run_again_of'), ['again_of'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('workflow_run', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_workflow_run_again_of'))
        batch_op.drop_column('again_of')
