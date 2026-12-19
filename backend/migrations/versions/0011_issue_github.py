"""🐙 issue: the GitHub issue it was imported from (repo, number, last seen state).

All nullable: the owner's own issues have none. One board issue per GitHub issue in an office (unique index;
SQLite lets NULL rows repeat).

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-19 16:49:36.881145

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import sqlmodel  # noqa: F401  (autogenerate may emit sqlmodel types)


# revision identifiers, used by Alembic.
revision: str = '0011'
down_revision: Union[str, Sequence[str], None] = '0010'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('issue', schema=None) as batch_op:
        batch_op.add_column(sa.Column('gh_repo', sqlmodel.sql.sqltypes.AutoString(), nullable=True))
        batch_op.add_column(sa.Column('gh_number', sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column('gh_state', sqlmodel.sql.sqltypes.AutoString(), nullable=True))
        batch_op.add_column(sa.Column('gh_synced_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=True))
        batch_op.create_index('ix_issue_github', ['office_id', 'gh_repo', 'gh_number'], unique=True)



def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('issue', schema=None) as batch_op:
        batch_op.drop_index('ix_issue_github')
        batch_op.drop_column('gh_synced_at')
        batch_op.drop_column('gh_state')
        batch_op.drop_column('gh_number')
        batch_op.drop_column('gh_repo')

