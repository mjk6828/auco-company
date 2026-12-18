"""employee routine and task kind

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-18 23:34:03.667267

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import sqlmodel  # noqa: F401  (autogenerate may emit sqlmodel types)


# revision identifiers, used by Alembic.
revision: str = '0002'
down_revision: Union[str, Sequence[str], None] = '0001'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('employee', schema=None) as batch_op:
        # existing employees get an empty routine; the app fills it from role presets for new hires
        batch_op.add_column(sa.Column('routine', sqlmodel.sql.sqltypes.AutoString(), nullable=False, server_default=''))

    with op.batch_alter_table('task', schema=None) as batch_op:
        # every task before this revision was a direct order
        batch_op.add_column(sa.Column('kind', sqlmodel.sql.sqltypes.AutoString(), nullable=False, server_default='order'))



def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('task', schema=None) as batch_op:
        batch_op.drop_column('kind')

    with op.batch_alter_table('employee', schema=None) as batch_op:
        batch_op.drop_column('routine')

