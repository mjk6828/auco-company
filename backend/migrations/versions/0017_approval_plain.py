"""📋 쉬운 말 승인: approval.plain, one line anyone can judge. Requests saved before it have none (the screen shows the
technical summary then).

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-20 01:29:33.002549

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import sqlmodel  # noqa: F401  (autogenerate may emit sqlmodel types)


# revision identifiers, used by Alembic.
revision: str = '0017'
down_revision: Union[str, Sequence[str], None] = '0016'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('approval', schema=None) as batch_op:
        batch_op.add_column(sa.Column('plain', sqlmodel.sql.sqltypes.AutoString(), server_default='', nullable=False))


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('approval', schema=None) as batch_op:
        batch_op.drop_column('plain')
