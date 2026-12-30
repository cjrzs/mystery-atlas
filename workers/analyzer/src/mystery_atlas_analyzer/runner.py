from __future__ import annotations

import time
from dataclasses import replace
from datetime import UTC, datetime
from functools import wraps
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .account_tables import PointEntry
from .book_budget import BudgetError, estimate_book
from .clues import CLUE_ENGINE_VERSION, extract_clues_from_report
from .contracts import (
    AnalysisCheckpoint,
    AnalysisProgress,
    ModelAdapter,
    ProgressCallback,
)
from .model_adapters import (
    AIRequestProgress,
    ModelConfigurationError,
    OpenAICompatibleAdapter,
)
from .pipeline import PipelineConfig, analyze_book
from .points import (
    OFFICIAL,
    Meter,
    VaultSettings,
    finish,
    is_platform_channel,
    resolve_model,
)
from .repository import SQLAlchemyAnalysisRepository
from .settings import AnalyzerSettings


def _resume_stage(
    checkpoint: AnalysisCheckpoint,
    *,
    total_chapters: int,
) -> tuple[str, int]:
    if checkpoint.reconciliation is not None:
        # The case reread/audit still runs after reconciliation; do not claim 96% "saving".
        return "full_book_reconciliation", 92
    if checkpoint.synthesis is not None:
        return "evidence_verification", 78
    if checkpoint.parts or len(checkpoint.chapters) >= total_chapters:
        return "book_synthesis", 65
    if checkpoint.chapters or checkpoint.chapter_work:
        progress = 5 + round(len(checkpoint.chapters) / total_chapters * 45)
        return "segment_analysis", progress
    return "source_validation", 1


def funded(kind):
    """Use only the payer and credential version pinned to this operation."""

    def decorate(fn):
        @wraps(fn)
        def run(job_id, *args, settings=None, repository=None, adapter=None, **kwargs):
            config = settings or AnalyzerSettings.from_env()
            repo = repository or SQLAlchemyAnalysisRepository(config.database_url)
            expected = (
                (args[0] if args else kwargs.get("token"))
                if kind == "identity"
                else kwargs.pop("billing_id", None)
            )
            token = None
            repo.billing_token = None
            try:
                with Session(repo.engine) as db, db.begin():
                    e = db.scalar(
                        select(PointEntry)
                        .where(PointEntry.active == f"{kind}:{job_id}")
                        .with_for_update()
                    )
                    if expected and (not e or e.id != expected):
                        raise BudgetError("该任务已失效。")
                    if e:
                        if kind != "book":
                            if e.state != "held" or e.active is None or e.claimed:
                                raise BudgetError("该任务正在处理。")
                            e.claimed = True
                        token = e.id
                        repo.billing_token = token
                        custom = resolve_model(db, token)
                        if custom:
                            config = replace(
                                config,
                                ai_base_url=OFFICIAL,
                                ai_provider="openai-compatible",
                                ai_api_key=custom["ai_api_key"],
                                reading_model=e.model,
                                truth_model=e.model,
                            )
                        elif VaultSettings().environment == "production" and not is_platform_channel(
                            config.ai_base_url,
                            config.reading_model,
                            config.truth_model,
                            config.ai_api_key,
                        ):
                            raise BudgetError("平台模型配置已变更，请联系管理员。")
                    elif (
                        adapter is None and kind == "book" and not kwargs.pop("operator_run", False)
                    ):
                        raise BudgetError("历史任务需要重新确认点数或个人密钥，请手动重试。")
                return fn(
                    job_id, *args, settings=config, repository=repo, adapter=adapter, **kwargs
                )
            except Exception as exc:
                finish(repo.engine, token)
                if kind == "book":
                    table = repo.table("analysis_jobs")
                    with repo.engine.begin() as conn:
                        conn.execute(
                            update(table)
                            .where(table.c.id == job_id, table.c.status.in_(["queued", "running"]))
                            .values(
                                status="failed",
                                error=str(exc)[:300]
                                if isinstance(exc, BudgetError)
                                else "分析启动失败，请重试。",
                            )
                        )
                elif kind == "identity" and token:
                    try:
                        repo.finish_identity_refresh(job_id, token, None, {})
                    except ValueError:
                        pass
                raise

        return run

    return decorate


def job_meter(repo):
    return Meter(repo.engine, repo.billing_token) if repo.billing_token else None


@funded("book")
def run_analysis_job(
    job_id: str,
    *,
    settings: AnalyzerSettings | None = None,
    adapter: ModelAdapter | None = None,
    repository: SQLAlchemyAnalysisRepository | None = None,
    on_progress: ProgressCallback | None = None,
) -> dict[str, Any]:
    current_settings = settings or AnalyzerSettings.from_env()
    repo = repository or SQLAlchemyAnalysisRepository(current_settings.database_url)
    loaded = repo.load_job(job_id)

    def stream_progress(update: AIRequestProgress) -> None:
        repo.heartbeat_job(
            job_id,
            call_id=update.call_id,
            task=update.task,
            response_chars=update.response_chars,
            content_idle_seconds=update.content_idle_seconds,
        )

    if adapter is None:
        if not current_settings.is_model_configured:
            repo.update_job(
                job_id,
                status="waiting_configuration",
                stage="waiting_for_ai_configuration",
                progress=0,
                error=("Configure MYSTERY_ATLAS_AI_BASE_URL and MYSTERY_ATLAS_AI_READING_MODEL"),
            )
            raise ModelConfigurationError("AI analysis provider is not configured")
        adapter = OpenAICompatibleAdapter(
            budget=job_meter(repo),
            base_url=current_settings.ai_base_url,
            api_key=current_settings.ai_api_key,
            job_id=job_id,
            work_id=loaded.work_id,
            edition_id=loaded.edition_id,
            timeout_seconds=current_settings.timeout_seconds,
            content_idle_timeout_seconds=(current_settings.content_idle_timeout_seconds),
            progress_callback=stream_progress,
        )

    resume_stage, resume_progress = _resume_stage(
        loaded.checkpoint,
        total_chapters=len(loaded.book.chapters),
    )
    current_stage = resume_stage
    current_progress = max(resume_progress, loaded.progress if loaded.status == "failed" else 0)
    current_detail = "resuming from the latest safe checkpoint"
    active_checkpoint = loaded.checkpoint

    def progress(update: AnalysisProgress) -> None:
        nonlocal current_stage, current_progress, current_detail
        current_stage = update.stage
        current_progress = update.progress
        current_detail = update.detail
        repo.update_job(
            job_id,
            status="running",
            stage=update.stage,
            progress=update.progress,
            error=None,
            stage_detail=update.detail,
        )
        if on_progress:
            on_progress(update)

    def checkpoint(update: AnalysisCheckpoint) -> None:
        nonlocal active_checkpoint
        active_checkpoint = update
        repo.save_checkpoint(job_id, update)

    repo.update_job(
        job_id,
        status="running",
        stage=current_stage,
        progress=current_progress,
        error=None,
        stage_detail=current_detail,
    )
    try:
        live = isinstance(adapter, OpenAICompatibleAdapter)
        estimate = estimate_book(
            (ch.text for ch in loaded.book.chapters),
            base_url=adapter.base_url if live else "https://api.deepseek.com",
            reading=current_settings.reading_model if live else "deepseek-flash",
            truth=current_settings.truth_model if live else "",
            chunk=current_settings.max_chunk_chars,
            overlap=current_settings.chunk_overlap_chars,
            batch=current_settings.chapters_per_batch,
        )
        if live:
            adapter = replace(adapter, budget=job_meter(repo))
        report = analyze_book(
            loaded.book,
            adapter,
            PipelineConfig(
                reading_model=current_settings.reading_model or "test-model",
                truth_model=current_settings.truth_model,
                max_chunk_chars=current_settings.max_chunk_chars,
                chunk_overlap_chars=current_settings.chunk_overlap_chars,
                chapters_per_batch=current_settings.chapters_per_batch,
                max_concurrency=current_settings.max_concurrency,
                synthesis_batch_chars=current_settings.synthesis_batch_chars,
            ),
            on_progress=progress,
            checkpoint=active_checkpoint,
            on_checkpoint=checkpoint,
            incremental=True,
        )
        report.engine["estimate"] = estimate.summary()
        progress(AnalysisProgress(stage="persistence", progress=96, detail="saving report"))
        counts = repo.persist_report(job_id, report)
        return {
            "job_id": job_id,
            "work_id": loaded.work_id,
            "edition_id": loaded.edition_id,
            "status": "completed",
            "audit": report.audit.model_dump(mode="json"),
            "persistence": counts,
        }
    except Exception as exc:
        repo.update_job(
            job_id,
            status="failed",
            stage=current_stage,
            progress=current_progress,
            error=str(exc)[:4000],
            stage_detail=str(exc) if isinstance(exc, BudgetError) else current_detail,
        )
        raise


@funded("clues")
def run_clue_refresh_job(
    job_id: str,
    *,
    settings: AnalyzerSettings | None = None,
    adapter: ModelAdapter | None = None,
    repository: SQLAlchemyAnalysisRepository | None = None,
    model_override: str | None = None,
) -> dict[str, Any]:
    """Re-extract investigative clues from a completed job while reusing prior chapter/book analysis."""
    current_settings = settings or AnalyzerSettings.from_env()
    repo = repository or SQLAlchemyAnalysisRepository(current_settings.database_url)
    _, report = repo.load_completed_report(job_id)

    if adapter is None:
        if not current_settings.is_model_configured:
            raise ModelConfigurationError("AI analysis provider is not configured")
        adapter = OpenAICompatibleAdapter(
            budget=job_meter(repo),
            base_url=current_settings.ai_base_url,
            api_key=current_settings.ai_api_key,
            job_id=job_id,
            work_id=report.work_id,
            edition_id=report.edition_id,
            timeout_seconds=current_settings.timeout_seconds,
            content_idle_timeout_seconds=current_settings.content_idle_timeout_seconds,
        )

    model = model_override or current_settings.reading_model or "deepseek-flash"
    started = time.monotonic()
    clues = extract_clues_from_report(
        report,
        adapter,
        model=model,
        max_concurrency=current_settings.max_concurrency,
    )
    elapsed_ms = round((time.monotonic() - started) * 1000)
    calls = list(getattr(adapter, "records", []))
    prices = [call.get("estimated_cny") for call in calls]
    refresh_meta = {
        "version": CLUE_ENGINE_VERSION,
        "model": model,
        "elapsed_ms": elapsed_ms,
        "calls": calls,
        "estimated_cny": round(sum(prices), 6) if prices and None not in prices else None,
        "clues_count": len(clues),
        "refreshed_at": datetime.now(UTC).isoformat(),
    }
    counts = repo.replace_work_clues(job_id, report, clues, refresh_meta=refresh_meta)
    return {
        "job_id": job_id,
        "work_id": report.work_id,
        "edition_id": report.edition_id,
        "clues": len(clues),
        "refresh": refresh_meta,
        "persistence": counts,
    }


@funded("identity")
def run_identity_refresh_job(
    job_id: str,
    token: str,
    *,
    settings: AnalyzerSettings | None = None,
    adapter: ModelAdapter | None = None,
    repository: SQLAlchemyAnalysisRepository | None = None,
) -> dict[str, int]:
    """Review only ambiguous names, leaving the original completed analysis available."""
    from .identities import VERSION, candidates, review_identities

    config = settings or AnalyzerSettings.from_env()
    repo = repository or SQLAlchemyAnalysisRepository(config.database_url)
    try:
        raw, report = repo.load_completed_report(job_id)
        state = raw.get("identity_refresh", {})
        if state.get("token") != token or state.get("status") != "running":
            raise ValueError("人物整理任务已失效")
        if not raw.get("chapters") or not report.chapters:
            raise ValueError("缺少原始章节分析")
        model = config.truth_model or config.reading_model
        pending = candidates(report.chapters) + candidates(report.chapters, report.investigation)
        if pending:
            if adapter is None:
                if not config.is_model_configured:
                    raise ModelConfigurationError("缺少人物复核模型")
                adapter = OpenAICompatibleAdapter(
                    budget=job_meter(repo),
                    base_url=config.ai_base_url,
                    api_key=config.ai_api_key,
                    job_id=job_id,
                    work_id=report.work_id,
                    edition_id=report.edition_id,
                    timeout_seconds=config.timeout_seconds,
                    content_idle_timeout_seconds=config.content_idle_timeout_seconds,
                )
            report.identity_links = review_identities(pending, adapter, model)
        else:
            report.identity_links = []
        meta = {"version": VERSION, "model": model, "calls": list(getattr(adapter, "records", []))}
        return repo.finish_identity_refresh(job_id, token, report, meta)
    except Exception:
        try:
            repo.finish_identity_refresh(job_id, token, None, {})
        except ValueError:
            pass  # A newer task owns the slot.
        raise
