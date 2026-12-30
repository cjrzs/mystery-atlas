"""Points are integer units, rounded up once per operation. No prompts or keys in ledger."""

from __future__ import annotations

import json
import os
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit

from cryptography.fernet import Fernet, InvalidToken
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from .account_tables import PointEntry, PointPlan, PointWallet, uid
from .book_budget import BudgetError, recorded_cost

OFFICIAL = "https://api.deepseek.com"
FLASH = "deepseek-flash"
OPENCODE_FLASH = "deepseek-v4.1-flash"
PACKS = {990: 990, 2990: 3150, 9900: 11000}
CHAT_CAP = 5
TRUTH_CAP = 50
IDENTITY_CAP = 30


def is_platform_channel(
    base_url: str, reading_model: str, truth_model: str, api_key: str
) -> bool:
    if not api_key or not base_url:
        return False
    cleaned = base_url.rstrip("/")
    if cleaned in (OFFICIAL, OFFICIAL + "/v1"):
        return reading_model == FLASH and (truth_model or FLASH) == FLASH
    parsed = urlsplit(cleaned)
    if parsed.scheme == "https" and parsed.hostname == "opencode.ai":
        return (
            reading_model == OPENCODE_FLASH
            and (truth_model or OPENCODE_FLASH) == OPENCODE_FLASH
        )
    return False


class VaultSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", ".env.local"), env_prefix="MYSTERY_ATLAS_", extra="ignore"
    )
    model_key_secret: str = ""
    environment: str = "development"


def vault():
    settings = VaultSettings()
    key = settings.model_key_secret
    if not key and settings.environment == "development":
        path = Path(".data/model-keys.fernet")
        path.parent.mkdir(exist_ok=True)
        if not path.exists():
            try:
                with os.fdopen(
                    os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb"
                ) as f:
                    f.write(Fernet.generate_key())
            except FileExistsError:
                pass
        key = path.read_text().strip()
    if not key:
        raise BudgetError("服务端还没有配置个人密钥保护，请联系管理员。")
    try:
        return Fernet(key)
    except ValueError:
        raise BudgetError("密钥保护配置无效，请联系管理员。") from None


def encrypt_key(user_id, key):
    return vault().encrypt(json.dumps([user_id, key]).encode()).decode()


def decrypt_key(w):
    if not w.secret:
        raise BudgetError("请重新配置个人 API Key。")
    try:
        owner, key = json.loads(vault().decrypt(w.secret.encode()))
        if owner != w.user_id:
            raise InvalidToken
        return key
    except (InvalidToken, ValueError):
        raise BudgetError("无法读取个人密钥，请重新验证。") from None


def now():
    return datetime.now(UTC).replace(tzinfo=None)


def month():
    return (now() + timedelta(hours=8)).strftime("%Y-%m")


def upsert(db, table):
    return (pg_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert)(table)


def monthly(db):
    p = db.get(PointPlan, 1)
    return p.monthly if p else 3000


def wallet(db, user_id, *, verified=False):
    # The write also serializes SQLite transactions. Always re-read after taking the lock.
    db.execute(
        upsert(db, PointWallet)
        .values(user_id=user_id, verified=verified)
        .on_conflict_do_nothing(index_elements=["user_id"])
    )
    w = db.get(PointWallet, user_id, with_for_update=True, populate_existing=True)
    if verified and not w.verified:
        w.verified = True
    period = month()
    if w.verified and w.month != period:
        if w.free:
            db.add(
                PointEntry(
                    user_id=user_id, month=w.month, kind="expire", label="免费点到期", delta=-w.free
                )
            )
        w.month = period
        w.free = monthly(db)
        db.add(
            PointEntry(
                user_id=user_id, month=period, kind="gift", label="本月免费额度", delta=w.free
            )
        )
        db.flush()
    return w


def active_filter(token):
    return (PointEntry.id == token, PointEntry.state == "held")


def reserve(db, w, kind, label, points, *, reference=None, token=None):
    if not w.verified:
        raise BudgetError("请先在「点数与模型」验证邮箱。")
    if w.personal and (not w.key_version or not w.secret):
        raise BudgetError("请重新验证个人密钥。")
    if type(points) is not int or points < 0:
        raise BudgetError("无法确定本次所需点数。")
    scope = f"{kind}:{reference}" if reference else None
    if scope and db.scalar(select(PointEntry.id).where(PointEntry.active == scope)):
        raise BudgetError("该任务已经在处理中，请刷新查看进度。")
    if (
        db.scalar(
            select(func.count())
            .select_from(PointEntry)
            .where(PointEntry.user_id == w.user_id, PointEntry.state == "held")
        )
        >= 4
    ):
        raise BudgetError("已有 4 个任务在进行中，请稍后再试。")
    cap = 0 if w.personal else points
    gap = cap - w.free - w.paid
    if gap > 0:
        raise BudgetError(
            f"本次需要 {cap:,} 点，可用 {w.free + w.paid:,} 点，还差 {gap:,} 点。请兑换点数或配置个人 API Key。"
        )
    gift = min(cap, w.free)
    w.free -= gift
    w.paid -= cap - gift
    entry = PointEntry(
        id=token or uid(),
        user_id=w.user_id,
        month=w.month,
        kind=kind,
        label=label[:320],
        ceiling=cap,
        free_hold=gift,
        active=scope,
        reference=reference,
        state="held",
        model=w.model if w.personal else FLASH,
        key_version=w.key_version if w.personal else None,
    )
    db.add(entry)
    db.flush()
    return entry.id


def settle(db, token, success):
    """Idempotent settlement. A hold from last month cannot generate new free credits."""
    if not token:
        return 0
    owner = db.scalar(select(PointEntry.user_id).where(*active_filter(token)))
    if not owner:
        return 0
    w = wallet(db, owner)
    e = db.scalar(
        select(PointEntry)
        .where(*active_filter(token))
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not e:
        return 0
    e.charged = min(e.ceiling, (e.units + 99999) // 100000) if success else 0
    w.paid += e.ceiling - max(e.free_hold, e.charged)
    if e.month == w.month:
        w.free += max(0, e.free_hold - e.charged)
    e.delta = -e.charged
    e.state = "done" if success else "released"
    e.active = None
    db.flush()
    return e.charged


def close_in_transaction(conn, token, success):
    if token:
        with Session(bind=conn, join_transaction_mode="rollback_only") as db:
            settle(db, token, success)
            db.commit()


def finish(engine, token, success=False):
    if token:
        with engine.begin() as conn:
            close_in_transaction(conn, token, success)


def weight(record):
    p = record.get("prompt_tokens")
    c = record.get("cached_tokens", 0)
    o = record.get("completion_tokens")
    if any(type(n) is not int or n < 0 for n in (p, c, o)) or c > p or p == 0:
        return None
    return (p - c) * 50 + c + o * 200


def record_call(db, token, record):
    amount = weight(record)
    cost = recorded_cost(record)
    result = db.execute(
        update(PointEntry)
        .where(*active_filter(token))
        .values(
            units=PointEntry.units + (amount or 0),
            cost=PointEntry.cost + (cost or 0),
            missing=PointEntry.missing + int(amount is None or cost is None),
            updated=now(),
        )
    )
    if result.rowcount != 1:
        raise BudgetError("本次任务已关闭。")


@dataclass(frozen=True)
class Meter:
    engine: object
    token: str

    def check(self):
        with Session(self.engine) as db:
            e = db.scalar(select(PointEntry).where(*active_filter(self.token)))
            if e is None:
                raise BudgetError("任务已关闭。")
            if e.key_version:
                w = db.get(PointWallet, e.user_id)
                if not w or not w.personal or w.key_version != e.key_version:
                    raise BudgetError("个人密钥已停用或变更，已暂停调用。")
            elif e.units > max(200, 3 * e.ceiling) * 100000 or e.missing >= 5:
                raise BudgetError("模型用量异常，已停止调用并解除冻结。")

    def add(self, record):
        with Session(self.engine) as db, db.begin():
            record_call(db, self.token, record)

    @contextmanager
    def attempt(self, base_url, model, body_bytes):
        self.check()
        record = {}
        try:
            yield record
        finally:
            self.add(record)


def resolve_model(db, token):
    e = db.scalar(select(PointEntry).where(*active_filter(token)))
    if not e:
        raise BudgetError("任务已结束，请刷新。")
    if not e.key_version:
        return None
    w = db.get(PointWallet, e.user_id)
    if not w or not w.personal or w.key_version != e.key_version:
        raise BudgetError("个人密钥已停用或更换，请重新确认。")
    return {
        "ai_base_url": OFFICIAL,
        "ai_api_key": decrypt_key(w),
        "ai_provider": "openai-compatible",
        "ai_reading_model": e.model,
        "ai_truth_model": e.model,
    }
