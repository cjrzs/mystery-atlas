"""Edition-bound reader assistant with persistent, chapter-scoped history."""

import asyncio
import json
import logging
from datetime import UTC, datetime, timedelta
from secrets import token_urlsafe
from threading import BoundedSemaphore
from typing import Annotated

import httpx
import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from ..assistant_context import graph_anchors
from ..assistant_history import PAGE_SIZE, Reading, checked_parts
from ..assistant_model import answer, replay
from ..assistant_tokens import issue, verify
from ..assistant_truth import completed_report
from ..assistant_usage import BudgetExceeded, Meter, active_meter, plan, record_incomplete, summary
from ..config import get_settings
from ..database import get_session
from ..hybrid import candidates, resolve
from ..models import User
from ..security import ALGORITHM, get_optional_user
from .library import private_reader_source
from .public import public_reader_source

router = APIRouter(prefix="/assistant", tags=["reader assistant"])
logger = logging.getLogger(__name__)
GUEST_COOKIE = "atlas_reader"
GUEST_TTL = 365 * 86400
slots = BoundedSemaphore(max(1, get_settings().ai_max_concurrency))
INSUFFICIENT = "当前可见原文不足以确认这一点。你可以问已出场的人物、发生的事或具体线索。"


class Scope(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    edition_id: str = Field(min_length=1, max_length=36)
    slug: str = Field(min_length=1, max_length=160)
    item_id: str | None = Field(default=None, min_length=1, max_length=36)
    through_chapter: int = Field(ge=1, le=999)
    truth_mode: bool = False


class Access(Scope):
    grant: str | None = Field(default=None, max_length=2048)


class Question(Access):
    question: str = Field(min_length=1, max_length=800)
    conversation: str | None = Field(default=None, max_length=2048)


class HistoryPage(Access):
    offset: int = Field(default=0, ge=0)


class OpenHistory(Access):
    id: str | None = Field(default=None, min_length=1, max_length=36)
    before: str | None = Field(default=None, min_length=1, max_length=36)


class Rename(Access):
    title: str = Field(min_length=1, max_length=80)


Database = Annotated[Session, Depends(get_session)]
Reader = Annotated[User | None, Depends(get_optional_user)]


def source(scope: Scope, session: Session, user: User | None):
    if scope.item_id:
        if not user:
            raise HTTPException(401, "登录已过期，请重新登录")
        item, work, edition, book = private_reader_source(
            scope.item_id, user, session, metadata_only=True
        )
        progress = item.current_chapter
        if edition.visibility == "private" and book.user_id != user.id:
            raise HTTPException(404, "私人档案不存在")
    else:
        if user:
            raise HTTPException(409, "请刷新页面，同步个人阅读进度")
        work, edition, book = public_reader_source(
            scope.slug, scope.edition_id, session, metadata_only=True
        )
        progress = 1
    if (
        not edition.is_available
        or edition.id != scope.edition_id
        or work.slug != scope.slug
        or edition.work_id != work.id
        or book.work_id != work.id
        or edition.visibility != work.visibility
    ):
        raise HTTPException(404, "书籍版本不可用")
    if book.structure_requires_review:
        raise HTTPException(409, "请先核对书籍章节结构和阅读范围")
    book._search_ready = resolve(book)
    if book._search_ready:
        size = book._search_ready.chapters
    else:
        if not isinstance(book.chapters, list) or any(
            not isinstance(ch, dict) or ch.get("number") != i
            for i, ch in enumerate(book.chapters, 1)
        ):
            raise HTTPException(409, "请先核对书籍章节结构和阅读范围")
        size = len(book.chapters)
    if scope.through_chapter > size:
        raise HTTPException(409, "超出本书章节范围")
    if scope.truth_mode and scope.through_chapter != size:
        raise HTTPException(403, "真相模式需要确认全书范围")
    return book, progress


@router.post("/confirm")
def confirm(
    scope: Scope,
    request: Request,
    response: Response,
    session: Database,
    user: Reader,
) -> dict:
    """Only called by the explicit spoiler confirmation dialog."""
    book, _ = source(scope, session, user)
    response.headers["Cache-Control"] = "private, no-store"
    if scope.truth_mode:
        actor = user.id if user else guest_identity(request)
        if not actor:
            actor = token_urlsafe(24)
            set_guest_cookie(response, actor)
        return {"grant": issue(book, actor, scope.through_chapter, "truth")}
    return {
        "grant": issue(
            book,
            user.id if user else "public",
            scope.through_chapter,
            "confirm" if user else "public-scope",
        )
    }


def guest_identity(request: Request) -> str | None:
    token = request.cookies.get(GUEST_COOKIE)
    if not token:
        return None
    try:
        claims = jwt.decode(
            token,
            get_settings().session_secret,
            algorithms=[ALGORITHM],
            audience="assistant-guest",
            options={"require": ["exp", "guest"]},
        )
    except jwt.InvalidTokenError:
        return None
    return claims["guest"]


def set_guest_cookie(response: Response, guest_id: str) -> None:
    settings = get_settings()
    guest = jwt.encode(
        {
            "aud": "assistant-guest",
            "guest": guest_id,
            "exp": datetime.now(UTC) + timedelta(seconds=GUEST_TTL),
        },
        settings.session_secret,
        algorithm=ALGORITHM,
    )
    response.set_cookie(
        GUEST_COOKIE,
        guest,
        max_age=GUEST_TTL,
        httponly=True,
        samesite="lax",
        secure=settings.session_cookie_secure
        if settings.session_cookie_secure is not None
        else settings.environment == "production",
    )


def access(scope: Access, request: Request, session: Session, user: User | None) -> Reading:
    book, progress = source(scope, session, user)
    guest = None if user else guest_identity(request) or token_urlsafe(24)
    if scope.truth_mode:
        if not scope.grant:
            raise HTTPException(403, "请先确认进入真相模式")
        grant = verify(scope.grant, book, user.id if user else guest, "truth")
        if grant["ceiling"] != scope.through_chapter:
            raise HTTPException(403, "书籍章节已改变，请重新确认")
    elif scope.through_chapter > progress:
        if not scope.grant:
            raise HTTPException(403, "超出阅读进度，请先确认阅读范围")
        grant = verify(
            scope.grant, book, user.id if user else "public", "confirm" if user else "public-scope"
        )
        if grant["ceiling"] < scope.through_chapter:
            raise HTTPException(403, "超出已确认的阅读范围")
    return Reading(book, user.id if user else None, guest, scope.through_chapter, scope.truth_mode)


class UsageQuery(Access):
    id: str | None = Field(default=None, min_length=1, max_length=36)


@router.post("/usage")
def usage(body: UsageQuery, request: Request, response: Response, session: Database, user: Reader):
    reading = access(body, request, session, user)
    response.headers["Cache-Control"] = "private, no-store"
    if body.id:
        reading.conversation(session, body.id)
    return {
        "index": "ready"
        if reading.book._search_ready
        else ("building" if getattr(reading.book, "_indexing", False) else "fallback"),
        "account": summary(session, reading, account=True),
        "book": summary(session, reading),
        "thread": summary(session, reading, body.id) if body.id else None,
    }


@router.post("/history")
def history(
    page: HistoryPage, request: Request, response: Response, session: Database, user: Reader
):
    response.headers["Cache-Control"] = "private, no-store"
    reading = access(page, request, session, user)
    rows = reading.summaries(session, page.offset, PAGE_SIZE + 1)
    return {"items": rows[:PAGE_SIZE], "more": len(rows) > PAGE_SIZE}


@router.post("/history/open")
def open_history(
    body: OpenHistory, request: Request, response: Response, session: Database, user: Reader
):
    response.headers["Cache-Control"] = "private, no-store"
    return access(body, request, session, user).detail(session, body.id, body.before)


@router.patch("/history/{conversation_id}", status_code=204)
def rename(
    conversation_id: str, body: Rename, request: Request, session: Database, user: Reader
) -> None:
    reading = access(body, request, session, user)
    row = reading.conversation(session, conversation_id, lock=True)
    row.title = body.title
    row.title_chapter = reading.ceiling
    row.title_truth_mode = reading.truth_mode
    session.commit()


@router.delete("/history/{conversation_id}", status_code=204)
def remove(
    conversation_id: str, body: Access, request: Request, session: Database, user: Reader
) -> None:
    access(body, request, session, user).remove(session, conversation_id)


def event(kind: str, **payload) -> str:
    return json.dumps({"type": kind, **payload}, ensure_ascii=False) + "\n"


@router.post("")
def ask(
    question: Question,
    request: Request,
    session: Database,
    user: Reader,
) -> StreamingResponse:
    settings = get_settings()
    reading = access(question, request, session, user)
    book, ceiling = reading.book, reading.ceiling
    expected, history = reading.context(session, question.conversation)
    bind = session.get_bind()
    model = (settings.ai_truth_model if reading.truth_mode else "") or settings.ai_reading_model
    if not settings.ai_base_url or not model:
        raise HTTPException(503, "本书助手尚未配置阅读模型")
    blocks = candidates(book, ceiling, reading.truth_mode)
    if not blocks:
        raise HTTPException(409, "当前阅读范围还没有可引用的原文")
    if reading.truth_mode:
        report = completed_report(session, book)
        output = replay(settings, question.question, history, blocks, report)
    else:
        anchors = graph_anchors(session, book, ceiling, question.question)
        output = answer(settings, question.question, history, ceiling, blocks, anchors)
    session.close()  # No database transaction while waiting for the model.

    async def stream():
        if not slots.acquire(blocking=False):
            yield event("error", message="本书助手正在处理其他提问，请稍后重试")
            return
        meter = Meter(*plan(question.question, reading.truth_mode))
        reader_token = active_meter.set(meter)
        finalized = False
        failure = "cancelled"
        replies = []
        try:
            yield event("start", through_chapter=ceiling, truth_mode=reading.truth_mode)
            async for part in output:
                checked_parts([part], ceiling, reading.truth_mode)
                replies.append(part)
                yield event("delta", **part)
            if not replies:
                message = (
                    "全书原文中没有找到足够依据，无法确认这一点。"
                    if reading.truth_mode
                    else INSUFFICIENT
                )
                replies.append({"text": message, "sources": []})
                yield event("delta", **replies[0])
            saved = await run_in_threadpool(
                reading.save, bind, expected, question.question, replies
            )
            finalized = True
            yield event("done", **saved)
        except BudgetExceeded:
            failure = "budget"
            yield event("error", message="已达到本轮用量上限，请缩小问题范围后重试")
        except HTTPException as exc:
            failure = "failed"
            yield event("error", message=exc.detail)
        except SQLAlchemyError as exc:
            failure = "failed"
            logger.warning("Conversation persistence failed (%s)", type(exc).__name__)
            yield event("error", message="对话保存失败，请重新打开会话后重试")
        except (TimeoutError, httpx.TimeoutException):
            failure = "failed"
            yield event("error", message="模型响应超时，请重试")
        except (httpx.HTTPError, ValueError, TypeError, AttributeError) as exc:
            failure = "failed"
            logger.warning("Reader assistant failed (%s)", type(exc).__name__)
            yield event("error", message="模型响应异常，未能完成核对，请重试")

        finally:
            slots.release()
            await output.aclose()
            active_meter.reset(reader_token)
            if not finalized and meter.calls:
                try:
                    await asyncio.shield(
                        asyncio.to_thread(
                            record_incomplete,
                            bind,
                            meter,
                            reading,
                            failure,
                            expected[0] if expected else None,
                        )
                    )
                except SQLAlchemyError:
                    logger.warning("Unable to save interrupted request usage")

    response = StreamingResponse(
        stream(),
        media_type="application/x-ndjson",
        headers={
            "Cache-Control": "private, no-store, no-transform",
            "X-Accel-Buffering": "no",
        },
    )
    if reading.guest_id and not guest_identity(request):
        set_guest_cookie(response, reading.guest_id)
    return response
