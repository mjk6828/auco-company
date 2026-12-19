"""📋 레시피: workflow.about/fields/deliverable/publish_stage (how a recipe shows itself, what its 결과물 is, its
발행 단계) and workflow_run.deliverable/rating (the 결과물 node fixed at start, the owner's 👍/✏️/👎).

Existing workflows: no line, no guides, the last node, "ready". Existing runs: no result node, no rating.

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-20 01:26:21.448124

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import sqlmodel  # noqa: F401  (autogenerate may emit sqlmodel types)


# revision identifiers, used by Alembic.
revision: str = '0016'
down_revision: Union[str, Sequence[str], None] = '0015'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('workflow', schema=None) as batch_op:
        batch_op.add_column(sa.Column('about', sqlmodel.sql.sqltypes.AutoString(), server_default='', nullable=False))
        batch_op.add_column(sa.Column('fields', sqlmodel.sql.sqltypes.AutoString(), server_default='{}', nullable=False))
        batch_op.add_column(sa.Column('deliverable', sqlmodel.sql.sqltypes.AutoString(), nullable=True))
        batch_op.add_column(sa.Column('publish_stage', sqlmodel.sql.sqltypes.AutoString(), server_default='ready', nullable=False))

    with op.batch_alter_table('workflow_run', schema=None) as batch_op:
        batch_op.add_column(sa.Column('deliverable', sqlmodel.sql.sqltypes.AutoString(), nullable=True))
        batch_op.add_column(sa.Column('rating', sqlmodel.sql.sqltypes.AutoString(), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('workflow_run', schema=None) as batch_op:
        batch_op.drop_column('rating')
        batch_op.drop_column('deliverable')

    with op.batch_alter_table('workflow', schema=None) as batch_op:
        batch_op.drop_column('publish_stage')
        batch_op.drop_column('deliverable')
        batch_op.drop_column('fields')
        batch_op.drop_column('about')
