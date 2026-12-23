"""Persist chapter-scoped conversations and their verified citations."""

import sqlalchemy as sa

from alembic import op

revision = "e86b7c3a9421"
down_revision = "d4e5f6a7b8c9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "assistant_conversations",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("guest_id", sa.String(64)),
        sa.Column(
            "import_id",
            sa.String(36),
            sa.ForeignKey("book_imports.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("structure_version", sa.String(80), nullable=False),
        sa.Column("title", sa.String(80)),
        sa.Column("title_chapter", sa.Integer()),
        sa.Column("last_position", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "(user_id IS NULL AND guest_id IS NOT NULL) OR "
            "(user_id IS NOT NULL AND guest_id IS NULL)",
            name="ck_assistant_one_reader",
        ),
    )
    op.create_index(
        "ix_assistant_reader_book",
        "assistant_conversations",
        ["user_id", "guest_id", "import_id", "structure_version"],
    )
    op.create_table(
        "assistant_turns",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "conversation_id",
            sa.String(36),
            sa.ForeignKey("assistant_conversations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("through_chapter", sa.Integer(), nullable=False),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("parts", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("conversation_id", "position", name="uq_assistant_turn_position"),
        sa.CheckConstraint("through_chapter >= 1", name="ck_assistant_chapter"),
    )


def downgrade() -> None:
    op.drop_table("assistant_turns")
    op.drop_table("assistant_conversations")
