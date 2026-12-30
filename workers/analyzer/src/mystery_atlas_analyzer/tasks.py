import logging
import os
from typing import Any

from celery import Celery
from celery.signals import worker_ready
from sqlalchemy import create_engine
from sqlalchemy.pool import NullPool

from .contracts import AnalysisProgress
from .pipeline import ANALYSIS_STAGES
from .recovery import claim_queued, reserve_recoveries
from .runner import run_analysis_job, run_clue_refresh_job
from .settings import AnalyzerSettings

REDIS_URL = os.getenv("MYSTERY_ATLAS_REDIS_URL", "redis://localhost:6379/0")
app = Celery("mystery_atlas_analyzer", broker=REDIS_URL, backend=REDIS_URL)

READING_STAGES = ANALYSIS_STAGES
TRUTH_STAGES = ANALYSIS_STAGES
logger = logging.getLogger(__name__)


@worker_ready.connect
def resume_interrupted_analyses(sender=None, **kwargs) -> None:
    if sender is None or sender.app is not app:
        return
    settings = AnalyzerSettings.from_env()
    try:
        engine = create_engine(settings.database_url, poolclass=NullPool)
        job_ids = reserve_recoveries(engine, worker_start=True)
    except Exception:
        logger.exception("Startup recovery unavailable; API watchdog will retry")
        return
    for job_id in job_ids:
        try:
            app.send_task("analyzer.analyze_edition", args=[job_id])
            logger.info("Resumed interrupted analysis job_id=%s", job_id)
        except Exception:
            logger.exception("Could not enqueue interrupted analysis job_id=%s", job_id)


@app.task(bind=True, name="analyzer.analyze_edition")
def analyze_edition(
    task: Any,
    job_id: str,
) -> dict[str, Any]:
    """Run the complete versioned whole-book analysis for one persisted job."""

    celery_task_id = task.request.id

    def update_celery_state(progress: AnalysisProgress) -> None:
        task.update_state(
            task_id=celery_task_id,
            state="PROGRESS",
            meta={
                "job_id": job_id,
                "stage": progress.stage,
                "progress": progress.progress,
                "detail": progress.detail,
            },
        )

    with claim_queued(AnalyzerSettings.from_env().database_url, job_id) as claimed:
        if not claimed:
            logger.info("Skipping duplicate or inactive job_id=%s", job_id)
            return {"job_id": job_id, "status": "skipped"}
        return run_analysis_job(job_id, on_progress=update_celery_state)


@app.task(bind=True, name="analyzer.refresh_clues")
def refresh_clues(
    task: Any,
    job_id: str,
    token: str,
) -> dict[str, Any]:
    """Low-cost clue reprocessing reusing an existing completed analysis job."""
    _ = task
    return run_clue_refresh_job(job_id,billing_id=token)


@app.task(name="analyzer.refresh_identities")
def refresh_identities(job_id: str, token: str) -> dict[str, Any]:
    from .runner import run_identity_refresh_job

    return run_identity_refresh_job(job_id, token)
