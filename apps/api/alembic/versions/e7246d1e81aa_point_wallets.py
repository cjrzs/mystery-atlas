"""Add points, model credentials, purchase orders and verification."""

from alembic import op
from mystery_atlas_analyzer.account_tables import TABLES

revision = "e7246d1e81aa"
down_revision = "9808fbdd179c"
branch_labels = None
depends_on = None


def upgrade():
    for table in TABLES:
        table.create(op.get_bind(), checkfirst=True)


def downgrade():
    import sqlalchemy as sa

    conn = op.get_bind()
    for table in TABLES[:-1]:
        if conn.scalar(sa.select(sa.literal(1)).select_from(table).limit(1)):
            raise RuntimeError("点数账户或订单仍有数据，请先备份并迁移。")
    for table in reversed(TABLES):
        table.drop(conn)
