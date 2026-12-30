from __future__ import annotations

import logging
import os
import subprocess
import sys
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from threading import Event, Thread

from fastapi import BackgroundTasks
from mystery_atlas_analyzer.recovery import reserve_recoveries
from sqlalchemy import update

from .config import Settings, get_settings
from .models import AnalysisJob

logger = logging.getLogger(__name__)


def release_orphan_holds():
    from datetime import timedelta

    from mystery_atlas_analyzer.points import PointEntry, now, settle
    from sqlalchemy import and_, or_, select

    from .database import SessionLocal

    with SessionLocal() as db:
        expired = or_(
            and_(
                PointEntry.kind.in_(["chat", "metadata"]),
                PointEntry.updated < now() - timedelta(minutes=30),
            ),
            and_(
                PointEntry.kind.in_(["identity", "clues"]),
                PointEntry.updated < now() - timedelta(hours=1),
            ),
            and_(
                PointEntry.kind == "book",
                or_(AnalysisJob.id.is_(None), AnalysisJob.status == "failed"),
            ),
        )
        ids = list(
            db.scalars(
                select(PointEntry.id)
                .outerjoin(AnalysisJob, AnalysisJob.id == PointEntry.reference)
                .where(PointEntry.state == "held", expired)
                .limit(100)
            )
        )
    for token in ids:
        with SessionLocal.begin() as db:
            settle(db, token, False)


def recover_stale_running_analyses() -> int:
    release_orphan_holds()
    return _dispatch_recoveries(get_settings(), include_waiting=False)


def start_stale_analysis_watchdog(
    *,
    interval_seconds: float = 60,
) -> Callable[[], None]:
    stopped = Event()

    def run() -> None:
        while not stopped.is_set():
            try:
                recover_stale_running_analyses()
            except Exception:
                logger.exception("Analysis heartbeat watchdog failed")
            if stopped.wait(interval_seconds):
                break

    thread = Thread(
        target=run,
        name="analysis-heartbeat-watchdog",
        daemon=True,
    )
    thread.start()

    def stop() -> None:
        stopped.set()
        thread.join(timeout=1)

    return stop


def ai_analysis_configured(settings: Settings | None = None) -> bool:
    current = settings or get_settings()
    return (
        current.ai_provider == "openai-compatible"
        and bool(current.ai_base_url)
        and bool(current.ai_reading_model)
    )


def _run_inline(job_id: str) -> None:
    from mystery_atlas_analyzer.runner import run_analysis_job

    # An inline subprocess may outlive an API restart. Short model calls and
    # CPU-only stages do not necessarily produce streaming heartbeats.
    stopped = Event()

    def keep_alive() -> None:
        from .database import SessionLocal

        while not stopped.wait(60):
            try:
                with SessionLocal.begin() as session:
                    changed = session.execute(
                        update(AnalysisJob)
                        .where(AnalysisJob.id == job_id, AnalysisJob.status == "running")
                        .values(heartbeat_at=datetime.now(UTC))
                    )
                    if not changed.rowcount:
                        return
            except Exception:
                logger.exception("Could not refresh inline heartbeat for job %s", job_id)

    heartbeat = Thread(target=keep_alive, daemon=True)
    heartbeat.start()
    try:
        run_analysis_job(job_id)
    except Exception as exc:
        # The runner persists full diagnostics for backend troubleshooting.
        # Keep background failures out of the ASGI response and browser logs.
        logger.error(
            "Analysis job %s failed (%s)",
            job_id,
            type(exc).__name__,
        )
    finally:
        stopped.set()
        heartbeat.join(timeout=1)


def _claim_inline_job(job_id: str) -> bool:
    from .database import SessionLocal

    with SessionLocal() as session:
        result = session.execute(
            update(AnalysisJob)
            .where(
                AnalysisJob.id == job_id,
                AnalysisJob.status == "queued",
            )
            .values(
                status="running",
                heartbeat_at=datetime.now(UTC),
                error=None,
            )
        )
        session.commit()
        return result.rowcount == 1


def _fail_inline_launch(job_id: str) -> None:
    from .database import SessionLocal

    with SessionLocal() as session:
        session.execute(
            update(AnalysisJob)
            .where(AnalysisJob.id == job_id, AnalysisJob.status == "running")
            .values(
                status="failed",
                error="analysis worker process could not start",
            )
        )
        from mystery_atlas_analyzer.points import PointEntry, settle
        from sqlalchemy import select

        token = session.scalar(select(PointEntry.id).where(PointEntry.active == "book:" + job_id))
        settle(session, token, False)
        session.commit()


def _spawn_inline(job_id: str) -> None:
    if not _claim_inline_job(job_id):
        return

    project_root = Path(__file__).resolve().parents[4]
    api_source = project_root / "apps" / "api" / "src"
    analyzer_source = project_root / "workers" / "analyzer" / "src"
    env = os.environ.copy()
    env["PYTHONPATH"] = os.pathsep.join(
        [
            str(api_source),
            str(analyzer_source),
            env.get("PYTHONPATH", ""),
        ]
    ).rstrip(os.pathsep)
    command = [
        sys.executable,
        "-c",
        (
            "import sys; "
            "from mystery_atlas_api.analysis_dispatch import _run_inline; "
            "_run_inline(sys.argv[1])"
        ),
        job_id,
    ]
    process_options: dict[str, object] = {
        "cwd": project_root,
        "env": env,
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
    }
    if os.name == "nt":
        process_options["creationflags"] = subprocess.CREATE_NO_WINDOW
    else:
        process_options["start_new_session"] = True
    try:
        subprocess.Popen(command, **process_options)
    except Exception:
        _fail_inline_launch(job_id)
        logger.error("Could not start analysis worker for job %s", job_id)


def _send_to_celery(job_id: str) -> None:
    from mystery_atlas_analyzer.tasks import app

    app.send_task("analyzer.analyze_edition", args=[job_id])


def _dispatch_clues(job_id, token, execution):
    from mystery_atlas_analyzer.points import finish

    from .database import engine

    try:
        if execution == "celery":
            from mystery_atlas_analyzer.tasks import app

            app.send_task("analyzer.refresh_clues", args=[job_id, token])
        else:
            from mystery_atlas_analyzer.runner import run_clue_refresh_job

            run_clue_refresh_job(job_id, billing_id=token)
    except Exception:
        finish(engine, token)
        logger.error("Clue refresh failed for %s", job_id)


def schedule_clue_refresh(job, background_tasks, settings, *, token):
    if not ai_analysis_configured(settings):
        return "waiting_configuration"
    background_tasks.add_task(_dispatch_clues, job.id, token, settings.analysis_execution)
    return "queued"


def _reset_runtime_telemetry(job: AnalysisJob) -> None:
    job.heartbeat_at = None
    job.current_call_id = None
    job.response_chars = 0
    job.content_idle_seconds = 0


def schedule_analysis(
    job: AnalysisJob,
    background_tasks: BackgroundTasks,
    settings: Settings | None = None,
    *,
    resume: bool = False,
) -> str:
    current = settings or get_settings()
    if not ai_analysis_configured(current):
        job.status = "waiting_configuration"
        if not resume:
            job.stage = "waiting_for_ai_configuration"
            job.progress = 0
        job.error = "Configure MYSTERY_ATLAS_AI_BASE_URL and MYSTERY_ATLAS_AI_READING_MODEL"
        return job.status

    _reset_runtime_telemetry(job)
    job.status = "queued"
    if not resume:
        job.stage = "source_validation"
        job.progress = 0
    job.error = None
    if current.analysis_execution == "celery":
        background_tasks.add_task(_send_to_celery, job.id)
    else:
        background_tasks.add_task(_spawn_inline, job.id)
    return job.status


def resume_waiting_analyses(settings: Settings | None = None) -> int:
    return _dispatch_recoveries(settings or get_settings(), include_waiting=True)


def _dispatch_recoveries(current: Settings, *, include_waiting: bool) -> int:
    from .database import engine

    job_ids = reserve_recoveries(
        engine,
        include_waiting=include_waiting and ai_analysis_configured(current),
        celery=current.analysis_execution == "celery",
    )
    target = _send_to_celery if current.analysis_execution == "celery" else _spawn_inline
    for job_id in job_ids:
        Thread(
            target=target,
            args=(job_id,),
            name=f"analysis-resume-{job_id[:8]}",
            daemon=True,
        ).start()
    return len(job_ids)


def dispatch_identity_refresh(job_id: str, token: str, execution: str) -> None:
    from mystery_atlas_analyzer.repository import SQLAlchemyAnalysisRepository
    from mystery_atlas_analyzer.runner import run_identity_refresh_job

    try:
        if execution == "celery":
            from mystery_atlas_analyzer.tasks import app

            app.send_task("analyzer.refresh_identities", args=[job_id, token])
        else:
            run_identity_refresh_job(job_id, token)
    except Exception:
        from mystery_atlas_analyzer.points import finish

        from .database import engine

        finish(engine, token)
        logger.error("Identity refresh failed for job %s", job_id)
        try:
            SQLAlchemyAnalysisRepository(get_settings().database_url).finish_identity_refresh(
                job_id, token, None, {}
            )
        except ValueError:
            pass
