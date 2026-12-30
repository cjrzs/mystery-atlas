"""Store incremental analysis results without rewriting an entire book."""

import sqlalchemy as sa

from alembic import op

revision = "da81baf91320"
down_revision = "aa351cb7e002"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "analysis_checkpoint_items",
        sa.Column(
            "job_id",
            sa.String(36),
            sa.ForeignKey("analysis_jobs.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("section", sa.String(64), primary_key=True),
        sa.Column("item_key", sa.String(160), primary_key=True),
        sa.Column("payload", sa.Text(), nullable=False),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM analysis_checkpoint_items")):
        raise RuntimeError("仍有未完成的分析断点，禁止删除。")
    op.drop_table("analysis_checkpoint_items")
