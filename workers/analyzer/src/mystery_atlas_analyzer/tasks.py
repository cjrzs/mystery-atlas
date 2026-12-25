import os
from typing import Any

from celery import Celery

from .contracts import AnalysisProgress
from .pipeline import ANALYSIS_STAGES
from .runner import run_analysis_job, run_clue_refresh_job

REDIS_URL = os.getenv("MYSTERY_ATLAS_REDIS_URL", "redis://localhost:6379/0")
app = Celery("mystery_atlas_analyzer", broker=REDIS_URL, backend=REDIS_URL)

READING_STAGES = ANALYSIS_STAGES
TRUTH_STAGES = ANALYSIS_STAGES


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

    return run_analysis_job(job_id, on_progress=update_celery_state)


@app.task(bind=True, name="analyzer.refresh_clues")
def refresh_clues(
    task: Any,
    job_id: str,
) -> dict[str, Any]:
    """Low-cost clue reprocessing reusing an existing completed analysis job."""
    _ = task
    return run_clue_refresh_job(job_id)


@app.task(name="analyzer.refresh_identities")
def refresh_identities(job_id: str, token: str) -> dict[str, Any]:
    from .runner import run_identity_refresh_job

    return run_identity_refresh_job(job_id, token)
