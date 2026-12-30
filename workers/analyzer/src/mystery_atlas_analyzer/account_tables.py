"""Shared tables for the HTTP service and the analysis worker."""

from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import BigInteger, CheckConstraint, Index, String, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


def timestamp():
    return datetime.now(UTC).replace(tzinfo=None)


def uid():
    return str(uuid4())


class PointPlan(Base):
    __tablename__ = "point_plans"
    id: Mapped[int] = mapped_column(primary_key=True)
    monthly: Mapped[int] = mapped_column(default=3000)


class PointWallet(Base):
    __tablename__ = "point_wallets"
    __table_args__ = (CheckConstraint("free >= 0 AND paid >= 0"),)
    user_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    month: Mapped[str] = mapped_column(default="")
    free: Mapped[int] = mapped_column(default=0)
    paid: Mapped[int] = mapped_column(default=0)
    verified: Mapped[bool] = mapped_column(default=False)
    challenge: Mapped[str | None]
    sent_at: Mapped[datetime | None]
    attempts: Mapped[int] = mapped_column(default=0)
    personal: Mapped[bool] = mapped_column(default=False)
    secret: Mapped[str | None] = mapped_column(Text)
    suffix: Mapped[str | None]
    key_version: Mapped[str | None]
    model: Mapped[str] = mapped_column(default="deepseek-flash")


class PointEntry(Base):
    __tablename__ = "point_entries"
    __table_args__ = (
        Index("ix_points_user_time", "user_id", "created"),
        Index("ix_points_expiry", "state", "updated"),
        CheckConstraint("charged >= 0 AND charged <= ceiling"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(String(36))
    kind: Mapped[str]
    label: Mapped[str]
    month: Mapped[str]
    state: Mapped[str] = mapped_column(default="done")
    claimed: Mapped[bool] = mapped_column(default=False)
    active: Mapped[str | None] = mapped_column(unique=True)
    reference: Mapped[str | None] = mapped_column(index=True)
    key_version: Mapped[str | None]
    model: Mapped[str] = mapped_column(default="")
    ceiling: Mapped[int] = mapped_column(default=0)
    free_hold: Mapped[int] = mapped_column(default=0)
    charged: Mapped[int] = mapped_column(default=0)
    delta: Mapped[int] = mapped_column(default=0)
    units: Mapped[int] = mapped_column(BigInteger, default=0)
    cost: Mapped[int] = mapped_column(BigInteger, default=0)
    missing: Mapped[int] = mapped_column(default=0)
    created: Mapped[datetime] = mapped_column(default=timestamp)
    updated: Mapped[datetime] = mapped_column(default=timestamp, onupdate=timestamp)


class PointOrder(Base):
    __tablename__ = "point_orders"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(index=True)
    pending: Mapped[str | None] = mapped_column(unique=True)
    state: Mapped[str] = mapped_column(default="pending")
    cents: Mapped[int]
    points: Mapped[int]
    digest: Mapped[str | None] = mapped_column(unique=True)
    suffix: Mapped[str | None]
    operator: Mapped[str | None]
    created: Mapped[datetime] = mapped_column(default=timestamp)
    redeemed: Mapped[datetime | None]


class RateWindow(Base):
    __tablename__ = "point_rate_windows"
    name: Mapped[str] = mapped_column(primary_key=True)
    window: Mapped[int]
    count: Mapped[int]


TABLES = [m.__table__ for m in (PointPlan, PointWallet, PointEntry, PointOrder, RateWindow)]
