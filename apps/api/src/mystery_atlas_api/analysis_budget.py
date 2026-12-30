from fastapi import HTTPException
from mystery_atlas_analyzer.account_tables import PointEntry
from mystery_atlas_analyzer.book_budget import Estimate, estimate_book
from mystery_atlas_analyzer.points import (
    FLASH,
    OFFICIAL,
    is_platform_channel,
    reserve,
    resolve_model,
    wallet,
)
from sqlalchemy import select

from .config import get_settings
from .models import BookImport


def account(db, user):
    settings = get_settings()
    return wallet(
        db, user.id, verified=not (settings.smtp_host and settings.smtp_from)
    )


def estimate_chapters(chapters: list[dict]) -> Estimate:
    settings = get_settings()
    return estimate_book(
        (ch.get("text") if isinstance(ch, dict) else None for ch in chapters),
        base_url=OFFICIAL,
        reading=FLASH,
        truth=FLASH,
        chunk=settings.ai_max_chunk_chars,
        overlap=settings.ai_chunk_overlap_chars,
        batch=settings.ai_chapters_per_batch,
    )


def check_import_budget(source):
    source.analysis_estimate = estimate_chapters(source.chapters).summary()


def edition_source(session, edition_id):
    return session.scalar(
        select(BookImport)
        .where(BookImport.edition_id == edition_id)
        .order_by(BookImport.created_at.desc())
        .limit(1)
    )


def model_settings(db, token):
    settings = get_settings()
    custom = resolve_model(db, token)
    if custom:
        return settings.model_copy(update=custom)
    if settings.environment == "production" and not is_platform_channel(
        settings.ai_base_url,
        settings.ai_reading_model,
        settings.ai_truth_model,
        settings.ai_api_key,
    ):
        raise HTTPException(503, "平台 Flash 模型暂不可用，请联系管理员或配置个人密钥。")
    return settings


def fund_book(session, user, job, source=None, request=None):
    source = source or edition_source(session, job.edition_id)
    if source is None:
        if get_settings().environment == "production":
            raise HTTPException(422, "缺少书籍正文，无法估价。")
        return get_settings()
    check_import_budget(source)
    w = account(session, user)
    cap = source.analysis_estimate["points"]
    if request:
        if get_settings().environment == "production" and (
            request.quoted_points is None or not request.model_source
        ):
            raise HTTPException(409, "请刷新页面，确认当前报价和模型。")
        mode = "personal" if w.personal else "platform"
        if request.model_source not in (None, mode) or request.quoted_points not in (
            None,
            0 if w.personal else cap,
        ):
            raise HTTPException(409, "模型设置或预估点数已变化，请刷新后再次确认。")
    token = reserve(
        session, w, "book", source.detected_title or source.original_name, cap, reference=job.id
    )
    if request is not None and not w.personal and source.finalized_at is None:
        # Only the first successful import includes this upload's platform metadata.
        metadata_units = session.scalar(
            select(PointEntry.units)
            .where(
                PointEntry.kind == "metadata",
                PointEntry.reference == source.id,
                PointEntry.user_id == user.id,
                PointEntry.key_version.is_(None),
                PointEntry.state == "done",
            )
            .order_by(PointEntry.created.desc())
            .limit(1)
        )
        if metadata_units:
            session.get(PointEntry, token).units = metadata_units
            session.flush()
    config = model_settings(session, token)
    if not config.ai_base_url or not config.ai_reading_model:
        from mystery_atlas_analyzer.points import settle

        settle(session, token, False)
    return config


def clear_analysis_result(session, job):
    job.result_summary = {}
