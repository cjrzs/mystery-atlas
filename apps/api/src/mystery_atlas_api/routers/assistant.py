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
from mystery_atlas_analyzer.book_budget import BudgetError
from mystery_atlas_analyzer.points import CHAT_CAP, TRUTH_CAP, Meter, finish, reserve
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from ..analysis_budget import account, model_settings
from ..assistant_context import chapter_summaries, graph_anchors, is_overview_question
from ..assistant_history import PAGE_SIZE, Reading, checked_parts
from ..assistant_model import answer, replay
from ..assistant_tokens import issue, verify
from ..assistant_truth import completed_report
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
INSUFFICIENT = "读到这里，我还没法确定。可以说说是哪个细节让你这么想的吗？"


class Scope(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    edition_id: str = Field(min_length=1, max_length=36)
    slug: str = Field(min_length=1, max_length=160)
    item_id: str | None = Field(default=None, min_length=1, max_length=36)
    through_chapter: int = Field(ge=1, le=2_147_483_647)
    truth_mode: bool = False


class Access(Scope):
    grant: str | None = Field(default=None, max_length=2048)


class Question(Access):
    question: str = Field(min_length=1, max_length=800)
    model_source: str | None = None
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


async def waiting_for_replay(output, interval: float = 10):
    """Keep the proxy alive without publishing unchecked drafts or a partial story."""

    async def collect():
        return [part async for part in output]

    task = asyncio.create_task(collect())
    try:
        while not task.done():
            done, _ = await asyncio.wait({task}, timeout=interval)
            if not done:
                yield None
        for part in task.result():
            yield part
    finally:
        if not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        await output.aclose()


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
    expected, history, recent = reading.context(session, question.conversation)
    bind = session.get_bind()
    token = None
    personal = False
    if user:
        w = account(session, user)
        personal = w.personal
        if question.model_source is not None and question.model_source != (
            "personal" if personal else "platform"
        ):
            raise HTTPException(409, "模型设置已变更，请确认付款方式后重新提问。")
        token = reserve(
            session,
            w,
            "chat",
            "真相复盘" if reading.truth_mode else "本书助手",
            TRUTH_CAP if reading.truth_mode else CHAT_CAP,
        )
        settings = model_settings(session, token).model_copy(
            update={"_point_meter": Meter(bind, token)}
        )
    elif settings.environment != "development" or not settings.allow_guest_ai:
        raise HTTPException(401, "登录后可用每月免费点数或个人密钥提问。")
    model = (settings.ai_truth_model if reading.truth_mode else "") or settings.ai_reading_model
    if not settings.ai_base_url or not model:
        raise HTTPException(503, "本书助手尚未配置阅读模型")
    blocks = candidates(book, ceiling, reading.truth_mode)
    if not blocks:
        raise HTTPException(409, "当前阅读范围还没有可引用的原文")
    if reading.truth_mode:
        report = completed_report(session, book)
        output = waiting_for_replay(replay(settings, question.question, history, blocks, report))
    else:
        summaries = (
            chapter_summaries(session, book, ceiling)
            if is_overview_question(question.question)
            else None
        )
        anchors = {} if summaries else graph_anchors(session, book, ceiling, question.question)
        if summaries:
            output = answer(
                settings,
                question.question,
                history,
                ceiling,
                blocks,
                anchors,
                summaries=summaries,
            )
        elif recent:
            output = answer(
                settings, question.question, history, ceiling, blocks, anchors, recent=recent
            )
        else:
            output = answer(settings, question.question, history, ceiling, blocks, anchors)
    session.expire_on_commit = False
    session.commit()
    session.close()  # No database transaction while waiting for the model.

    async def stream():
        if not slots.acquire(blocking=False):
            finish(bind, token)
            yield event("error", message="本书助手正在处理其他提问，请稍后重试")
            return
        replies = []
        try:
            yield event("start", through_chapter=ceiling, truth_mode=reading.truth_mode)
            async for part in output:
                if part is None and reading.truth_mode:
                    yield "\n"  # Empty NDJSON lines carry no data and are ignored by the reader.
                    continue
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
                reading.save, bind, expected, question.question, replies, token
            )
            yield event("done", **saved)
        except BudgetError as exc:
            yield event("error", message=str(exc))
        except HTTPException as exc:
            yield event("error", message=exc.detail)
        except SQLAlchemyError as exc:
            logger.warning("Conversation persistence failed (%s)", type(exc).__name__)
            yield event("error", message="对话保存失败，请重新打开会话后重试")
        except (TimeoutError, httpx.TimeoutException):
            yield event("error", message="模型响应超时，请重试")
        except httpx.HTTPStatusError as exc:
            logger.warning("Reader model returned HTTP %s", exc.response.status_code)
            message = (
                "模型服务暂时无法计费，请联系管理员检查账户余额。"
                if exc.response.status_code == 402
                else "模型服务暂时不可用，请稍后重试"
            )
            if (
                getattr(settings, "_point_meter", None)
                and personal
                and exc.response.status_code in (401, 402, 403)
            ):
                message = "个人密钥无效或余额不足，请检查个人模型设置。本次未扣平台点数。"
            yield event("error", message=message)
        except (httpx.HTTPError, ValueError, TypeError, AttributeError) as exc:
            logger.warning("Reader assistant failed (%s)", type(exc).__name__)
            yield event("error", message="模型响应异常，未能完成核对，请重试")

        finally:
            slots.release()
            finish(bind, token)
            await output.aclose()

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
