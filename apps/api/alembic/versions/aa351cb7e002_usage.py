"""Persist scope-filtered per-request model accounting."""

import sqlalchemy as sa

from alembic import op

revision = "aa351cb7e002"
down_revision = "f8dea21930b5"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "assistant_usage",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("reader", sa.String(120), nullable=False),
        sa.Column(
            "import_id",
            sa.String(36),
            sa.ForeignKey("book_imports.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("structure_version", sa.String(80), nullable=False),
        sa.Column("conversation_id", sa.String(36)),
        sa.Column("turn_id", sa.String(36)),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("cost_units", sa.Integer()),
        *(
            sa.Column(name, sa.Integer(), nullable=False)
            for name in (
                "through_chapter",
                "prompt_tokens",
                "cached_tokens",
                "completion_tokens",
                "elapsed_ms",
            )
        ),
        *(sa.Column(name, sa.Boolean(), nullable=False) for name in ("truth_mode", "estimated")),
        *(sa.Column(name, sa.JSON(), nullable=False) for name in ("calls", "retrieval")),
        *(
            sa.Column(name, sa.DateTime(timezone=True), nullable=False)
            for name in ("created_at", "updated_at")
        ),
    )
    op.create_index(
        "ix_usage_scope",
        "assistant_usage",
        ["reader", "import_id", "structure_version", "through_chapter"],
    )
    op.create_index("ix_usage_thread", "assistant_usage", ["conversation_id", "turn_id"])


def downgrade():
    op.drop_table("assistant_usage")
