"""🐙 issue: the last report posted to its GitHub issue (comment URL, when). Nullable: nothing posted yet.

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-19 17:15:12.602450

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import sqlmodel  # noqa: F401  (autogenerate may emit sqlmodel types)


# revision identifiers, used by Alembic.
revision: str = '0012'
down_revision: Union[str, Sequence[str], None] = '0011'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('issue', schema=None) as batch_op:
        batch_op.add_column(sa.Column('gh_comment_url', sqlmodel.sql.sqltypes.AutoString(), nullable=True))
        batch_op.add_column(sa.Column('gh_commented_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=True))



def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('issue', schema=None) as batch_op:
        batch_op.drop_column('gh_commented_at')
        batch_op.drop_column('gh_comment_url')

