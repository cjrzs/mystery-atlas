"""Coordinate whole-book recovery across API replicas and Celery workers."""

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta

from sqlalchemy import DateTime, and_, column, create_engine, or_, select, table, text, update
from sqlalchemy.engine import Engine
from sqlalchemy.pool import NullPool

HEARTBEAT_EXPIRED = "analysis worker heartbeat expired; resume from checkpoint"
RECOVERY_PENDING = "resuming from the latest safe checkpoint"
# Keep this projection small. A single result_summary may contain an entire novel's analysis.
jobs = table(
    "analysis_jobs",
    *(
        column(name)
        for name in (
            "id",
            "work_id",
            "edition_id",
            "track",
            "status",
            "error",
            "stage_detail",
            "current_call_id",
            "response_chars",
            "content_idle_seconds",
        )
    ),
    *(
        column(name, DateTime(timezone=True))
        for name in ("created_at", "updated_at", "heartbeat_at")
    ),
)
works = table("works", column("id"), column("status"))


@contextmanager
def claim_queued(database_url: str, job_id: str) -> Iterator[bool]:
    """One consumer per job, even for duplicate broker messages.

    Keep the Postgres session open without an idle transaction. NullPool closes
    the physical session (and releases its lock) on exit, including exceptions.
    """
    engine = create_engine(database_url, poolclass=NullPool)
    with engine.connect() as conn:
        with conn.begin():
            acquired = conn.dialect.name != "postgresql" or conn.scalar(
                text("SELECT pg_try_advisory_lock(hashtextextended(:key, 0))"),
                {"key": "atlas:analysis:" + job_id},
            )
            now = datetime.now(UTC)
            claimed = (
                acquired
                and conn.execute(
                    update(jobs)
                    .where(jobs.c.id == job_id, jobs.c.status == "queued")
                    .values(status="running", updated_at=now, heartbeat_at=now, error=None)
                ).rowcount
                == 1
            )
        try:
            yield bool(claimed)
        except Exception:
            # The runner records model errors itself. Also close failures before
            # the runner starts (e.g. an invalid checkpoint), without retry loops.
            if claimed:
                with conn.begin():
                    conn.execute(
                        update(jobs)
                        .where(jobs.c.id == job_id, jobs.c.status == "running")
                        .values(
                            status="failed",
                            error="analysis worker could not load job",
                            updated_at=datetime.now(UTC),
                        )
                    )
            raise


def reserve_recoveries(
    engine: Engine,
    *,
    worker_start: bool = False,
    include_waiting: bool = False,
    celery: bool = True,
    now: datetime | None = None,
    timeout_seconds: int = 300,
) -> list[str]:
    """Commit before publishing. A lost publish becomes eligible again after timeout."""
    now = now or datetime.now(UTC)
    cutoff = now - timedelta(seconds=timeout_seconds)
    postgres = celery and engine.dialect.name == "postgresql"
    running = jobs.c.status == "running"
    if not (worker_start and postgres):
        running = and_(
            running,
            or_(
                jobs.c.heartbeat_at < cutoff,
                and_(jobs.c.heartbeat_at.is_(None), jobs.c.updated_at < cutoff),
            ),
        )

    newer = jobs.alias("newer")
    interrupted = and_(
        jobs.c.status == "failed",
        jobs.c.error == HEARTBEAT_EXPIRED,
        select(works.c.id)
        .where(works.c.id == jobs.c.work_id, works.c.status == "analyzing")
        .exists(),
        ~select(newer.c.id)
        .where(
            newer.c.edition_id == jobs.c.edition_id,
            newer.c.track == jobs.c.track,
            newer.c.created_at > jobs.c.created_at,
        )
        .exists(),
    )
    queued = jobs.c.updated_at < cutoff
    if include_waiting or worker_start:
        # Preserve startup replay for queued jobs when the broker lost its queue.
        # A simultaneous API/worker startup must not publish a second recovery.
        queued = or_(queued, jobs.c.stage_detail.is_distinct_from(RECOVERY_PENDING))
    eligible = or_(
        running,
        interrupted,
        and_(jobs.c.status == "queued", queued),
        jobs.c.status == "waiting_configuration" if include_waiting else False,
    )
    reserved = []
    with engine.begin() as conn:
        rows = conn.execute(
            select(jobs.c.id, jobs.c.status).where(eligible).with_for_update(skip_locked=True)
        ).all()
        for job_id, status in rows:
            if postgres and not conn.scalar(
                text("SELECT pg_try_advisory_xact_lock(hashtextextended(:key, 0))"),
                {"key": "atlas:analysis:" + job_id},
            ):
                continue
            changed = conn.execute(
                update(jobs)
                .where(jobs.c.id == job_id, jobs.c.status == status, eligible)
                .values(
                    status="queued",
                    error=None,
                    updated_at=now,
                    heartbeat_at=None,
                    current_call_id=None,
                    response_chars=0,
                    content_idle_seconds=0,
                    stage_detail=RECOVERY_PENDING,
                )
            )
            if changed.rowcount == 1:
                reserved.append(job_id)
    return reserved
