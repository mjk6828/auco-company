"""📋 내 일: office.icon (the card's emoji) and office.brief (일 메모, the owner's standing rules).

Existing offices get 🏠 and an empty memo.

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-20 01:23:29.072545

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import sqlmodel  # noqa: F401  (autogenerate may emit sqlmodel types)


# revision identifiers, used by Alembic.
revision: str = '0015'
down_revision: Union[str, Sequence[str], None] = '0014'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('office', schema=None) as batch_op:
        batch_op.add_column(sa.Column('icon', sqlmodel.sql.sqltypes.AutoString(), server_default='🏠', nullable=False))
        batch_op.add_column(sa.Column('brief', sqlmodel.sql.sqltypes.AutoString(), server_default='', nullable=False))


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('office', schema=None) as batch_op:
        batch_op.drop_column('brief')
        batch_op.drop_column('icon')
