"""Keep upload estimates and durable whole-book reservations."""

import sqlalchemy as sa
from alembic import op

revision = "9808fbdd179c"
down_revision = "da81baf91320"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("book_imports", sa.Column("analysis_estimate", sa.JSON(), nullable=True))
    op.add_column("analysis_jobs", sa.Column("budget_micro_cny", sa.Integer(), nullable=True))


def downgrade():
    op.drop_column("analysis_jobs", "budget_micro_cny")
    op.drop_column("book_imports", "analysis_estimate")
