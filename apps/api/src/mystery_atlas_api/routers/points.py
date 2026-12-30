"""Authenticated points, monthly grants, mail verification and manual payments."""

import hashlib
import hmac
import secrets
import smtplib
import ssl
import time
from datetime import timedelta
from email.message import EmailMessage
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from mystery_atlas_analyzer.account_tables import (
    PointEntry,
    PointOrder,
    PointPlan,
    PointWallet,
    RateWindow,
    uid,
)
from mystery_atlas_analyzer.points import (
    OFFICIAL,
    PACKS,
    encrypt_key,
    month,
    monthly,
    now,
    upsert,
)
from pydantic import BaseModel, Field, SecretStr
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..analysis_budget import account
from ..config import get_settings
from ..database import get_session
from ..models import User
from ..security import get_current_user, require_admin


def private(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


router = APIRouter(prefix="/points", tags=["points"], dependencies=[Depends(private)])
DB = Annotated[Session, Depends(get_session)]
Reader = Annotated[User, Depends(get_current_user)]
Admin = Annotated[User, Depends(require_admin)]


def limit(db, name, maximum, seconds=3600):
    window = int(time.time()) // seconds
    key = hashlib.sha256(name.encode()).hexdigest()
    stmt = upsert(db, RateWindow).values(name=key, window=window, count=1)
    from sqlalchemy import case

    count = db.scalar(
        stmt.on_conflict_do_update(
            index_elements=["name"],
            set_={
                "window": window,
                "count": case((RateWindow.window == window, RateWindow.count + 1), else_=1),
            },
        ).returning(RateWindow.count)
    )
    if count > maximum:
        raise HTTPException(429, "操作过于频繁，请稍后再试。")


def challenge(user, code):
    return hmac.digest(
        get_settings().session_secret.encode(), (user.id + ":" + code).encode(), "sha256"
    ).hex()


@router.post("/verification")
def send_code(db: DB, user: Reader, request: Request):
    w = account(db, user)
    if w.verified:
        return {"verified": True}
    s = get_settings()
    if not s.smtp_host or not s.smtp_from:
        raise HTTPException(503, "邮箱验证服务尚未配置，请联系管理员。")
    if w.sent_at and w.sent_at > now() - timedelta(minutes=1):
        raise HTTPException(429, "请在一分钟后重新发送。")
    limit(db, "email:" + user.id, 5)
    limit(db, "mail-ip:" + request.client.host, 30)
    code = f"{secrets.randbelow(1000000):06d}"
    w.challenge = challenge(user, code)
    w.sent_at = now()
    w.attempts = 0
    db.commit()
    msg = EmailMessage()
    msg["Subject"] = "谜案经纬邮箱验证"
    msg["To"] = user.email
    msg["From"] = s.smtp_from
    msg.set_content("你的验证码是 " + code + "，10 分钟内有效。请勿透露给他人。")
    try:
        with smtplib.SMTP_SSL(
            s.smtp_host, s.smtp_port, timeout=12, context=ssl.create_default_context()
        ) as client:
            if s.smtp_user:
                client.login(s.smtp_user, s.smtp_password)
            client.send_message(msg)
    except (OSError, smtplib.SMTPException):
        raise HTTPException(503, "邮件发送失败，请稍后重试。") from None
    return {"sent": True}


class Code(BaseModel):
    code: str = Field(min_length=1, max_length=80)


@router.post("/verify")
def verify(body: Code, db: DB, user: Reader):
    w = account(db, user)
    if not w.verified:
        if (
            not w.challenge
            or not w.sent_at
            or w.sent_at < now() - timedelta(minutes=10)
            or w.attempts >= 5
        ):
            raise HTTPException(400, "请重新获取验证码。")
        if not hmac.compare_digest(w.challenge, challenge(user, body.code.strip())):
            w.attempts += 1
            db.commit()
            raise HTTPException(400, "验证码有误。")
        w.verified = True
        w.challenge = None
        user.email_verified = True
        db.flush()
        w = account(db, user)
    db.commit()
    return {"verified": True, "free": w.free}


def order_view(o):
    return {
        "id": o.id,
        "state": o.state,
        "points": o.points,
        "cents": o.cents,
        "suffix": o.suffix,
        "created": o.created.isoformat() + "Z",
    }


@router.get("")
def balance(db: DB, user: Reader):
    w = account(db, user)
    db.flush()
    rows = db.scalars(
        select(PointEntry)
        .where(PointEntry.user_id == user.id)
        .order_by(PointEntry.created.desc())
        .limit(60)
    )
    entries = [
        {
            "id": e.id,
            "kind": e.kind,
            "label": e.label,
            "delta": e.delta,
            "state": e.state,
            "ceiling": e.ceiling,
            "personal": bool(e.key_version),
            "created": e.created.isoformat() + "Z",
        }
        for e in rows
    ]
    held = (
        db.scalar(
            select(func.sum(PointEntry.ceiling)).where(
                PointEntry.user_id == user.id, PointEntry.state == "held"
            )
        )
        or 0
    )
    orders = [
        order_view(o)
        for o in db.scalars(
            select(PointOrder)
            .where(PointOrder.user_id == user.id)
            .order_by(PointOrder.created.desc())
            .limit(20)
        )
    ]
    result = {
        "free": w.free,
        "paid": w.paid,
        "held": held,
        "verified": w.verified,
        "monthly": monthly(db),
        "month": w.month,
        "personal": w.personal,
        "suffix": w.suffix,
        "model": w.model,
        "entries": entries,
        "packs": [{"cents": k, "points": v} for k, v in PACKS.items()],
        "orders": orders,
        "instructions": get_settings().purchase_instructions,
    }
    db.commit()
    return result


class KeyRequest(BaseModel):
    key: SecretStr
    model: Literal["deepseek-flash", "deepseek-v4-pro"]


@router.put("/model")
def save_key(body: KeyRequest, db: DB, user: Reader):
    key = body.key.get_secret_value().strip()
    if not 16 <= len(key) <= 512 or not key.isascii() or not key.isprintable() or " " in key:
        raise HTTPException(422, "请检查密钥格式。")
    w = account(db, user)
    if not w.verified:
        raise HTTPException(403, "请先验证邮箱。")
    limit(db, "key:" + user.id, 12)
    encrypted = encrypt_key(user.id, key)
    db.commit()
    try:
        response = httpx.get(
            OFFICIAL + "/models",
            headers={"Authorization": "Bearer " + key},
            timeout=10,
            follow_redirects=False,
            trust_env=False,
        )
        response.raise_for_status()
        if not any(m.get("id") == body.model for m in response.json()["data"]):
            raise HTTPException(422, "这把密钥没有所选模型权限。")
    except (httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError):
        raise HTTPException(422, "模型验证失败，请检查密钥和网络。当前设置保持不变。") from None
    w = account(db, user)
    w.secret = encrypted
    w.suffix = key[-4:]
    w.personal = True
    w.model = body.model
    w.key_version = uid()
    db.commit()
    return {"suffix": w.suffix}


@router.post("/model/{action}")
def change_model(action: Literal["platform", "personal", "remove"], db: DB, user: Reader):
    w = account(db, user)
    if action == "personal" and not w.secret:
        raise HTTPException(422, "请先添加个人密钥。")
    if action == "remove":
        w.secret = w.suffix = w.key_version = None
    w.personal = action == "personal"
    db.commit()
    return {"personal": w.personal}


class Purchase(BaseModel):
    cents: int = Field(strict=True)


@router.post("/orders")
def order(body: Purchase, user: Reader, db: DB):
    w = account(db, user)
    if not w.verified:
        raise HTTPException(403, "请先验证邮箱。")
    if body.cents not in PACKS:
        raise HTTPException(422, "套餐已变更，请刷新。")
    if db.scalar(select(PointOrder.id).where(PointOrder.pending == user.id)):
        raise HTTPException(409, "已有待核款订单。")
    limit(db, "order:" + user.id, 10)
    item = PointOrder(user_id=user.id, pending=user.id, cents=body.cents, points=PACKS[body.cents])
    db.add(item)
    db.commit()
    return order_view(item)


def digest(code):
    return hashlib.sha256(code.strip().replace("-", "").upper().encode()).hexdigest()


@router.post("/redeem")
def redeem(body: Code, user: Reader, db: DB):
    w = account(db, user)
    if not w.verified:
        raise HTTPException(403, "请先验证邮箱。")
    limit(db, "redeem:" + user.id, 20, 600)
    row = db.execute(
        update(PointOrder)
        .where(
            PointOrder.user_id == user.id,
            PointOrder.state == "issued",
            PointOrder.digest == digest(body.code),
        )
        .values(state="redeemed", redeemed=now())
        .returning(PointOrder.id, PointOrder.points)
    ).first()
    if not row:
        db.commit()
        raise HTTPException(400, "兑换码无效、已使用或与当前账号不匹配。")
    w.paid += row.points
    db.add(
        PointEntry(
            user_id=user.id,
            month=month(),
            kind="purchase",
            label="兑换码充值",
            reference=row.id,
            delta=row.points,
        )
    )
    db.commit()
    return {"points": row.points}


@router.post("/admin/orders/{order_id}/{action}")
def issue(order_id: str, action: Literal["issue", "void", "replace"], user: Admin, db: DB):
    code = secrets.token_hex(16).upper()
    prefix = "-".join(code[i : i + 8] for i in range(0, len(code), 8))
    where = [PointOrder.id == order_id]
    if action == "void":
        where.append(PointOrder.state.in_(["pending", "issued"]))
        values = {"state": "void"}
    else:
        where.append(PointOrder.state == ("pending" if action == "issue" else "issued"))
        values = {"state": "issued", "digest": digest(prefix), "suffix": prefix[-4:]}
    result = db.execute(
        update(PointOrder).where(*where).values(**values, pending=None, operator=user.id)
    )
    if not result.rowcount:
        raise HTTPException(409, "订单状态已更新，请刷新后核对。")
    db.commit()
    return {"code": prefix if action != "void" else None}


class Gift(BaseModel):
    monthly: int = Field(ge=0, le=100000, strict=True)


@router.put("/admin/gift")
def gift(body: Gift, db: DB, user: Admin):
    db.execute(
        upsert(db, PointPlan)
        .values(id=1, monthly=body.monthly)
        .on_conflict_do_update(index_elements=["id"], set_={"monthly": body.monthly})
    )
    db.commit()
    return {"monthly": body.monthly}


@router.get("/admin")
def dashboard(db: DB, user: Admin, search: str = "", offset: int = 0):
    skip = max(0, offset)
    orders = [
        {**order_view(o), "email": email}
        for o, email in db.execute(
            select(PointOrder, User.email)
            .join(User, User.id == PointOrder.user_id)
            .where(User.email.icontains(search[:200], autoescape=True))
            .order_by(PointOrder.created.desc())
            .offset(skip)
            .limit(50)
        )
    ]
    plan = monthly(db)
    wallets = [
        {
            "email": email,
            "free": (w.free if w.month == month() else plan) if w.verified else 0,
            "paid": w.paid,
            "verified": w.verified,
        }
        for w, email in db.execute(
            select(PointWallet, User.email)
            .join(User, User.id == PointWallet.user_id)
            .where(User.email.icontains(search[:200], autoescape=True))
            .order_by(User.email)
            .offset(skip)
            .limit(50)
        )
    ]
    revenue = (
        db.scalar(
            select(func.sum(PointOrder.cents)).where(PointOrder.state.in_(["issued", "redeemed"]))
        )
        or 0
    )
    cost, missing = db.execute(
        select(func.sum(PointEntry.cost), func.sum(PointEntry.missing)).where(
            PointEntry.key_version.is_(None)
        )
    ).one()
    return {
        "orders": orders,
        "users": wallets,
        "monthly": plan,
        "revenue": revenue / 100,
        "cost": (cost or 0) / 1_000_000,
        "missing": missing or 0,
    }
