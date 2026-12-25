"""🙋 골라 주기: workflow_run.picks (JSON: step → what the owner picked from its report). Whether a step asks for a
pick lives in the existing nodes JSON. Existing runs have no picks.

Revision ID: 0022
Revises: 0021
Create Date: 2026-12-26 00:10:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import sqlmodel  # noqa: F401


revision: str = '0022'
down_revision: Union[str, Sequence[str], None] = '0021'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('workflow_run', schema=None) as batch_op:
        batch_op.add_column(sa.Column('picks', sqlmodel.sql.sqltypes.AutoString(), server_default='{}', nullable=False))


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('workflow_run', schema=None) as batch_op:
        batch_op.drop_column('picks')
