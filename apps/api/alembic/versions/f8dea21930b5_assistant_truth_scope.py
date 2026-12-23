"""Mark truth-mode turns and titles. NULL denotes a legacy unclassified record."""

import sqlalchemy as sa

from alembic import op

revision = "f8dea21930b5"
down_revision = "e86b7c3a9421"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("assistant_conversations", sa.Column("title_truth_mode", sa.Boolean()))
    op.add_column("assistant_turns", sa.Column("truth_mode", sa.Boolean()))


def downgrade() -> None:
    op.drop_column("assistant_turns", "truth_mode")
    op.drop_column("assistant_conversations", "title_truth_mode")
