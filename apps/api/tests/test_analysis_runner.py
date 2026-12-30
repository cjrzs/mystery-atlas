import tempfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import Event

import pytest
from fastapi import BackgroundTasks
from mystery_atlas_analyzer.contracts import (
    AnalysisCheckpoint,
    BookEditorial,
    BookSynthesis,
    ChapterAnalysis,
    ClaimAuditResult,
    ClaimFinding,
    ClaimMergeResult,
    EvidenceFinding,
    PartSynthesis,
    PersonFinding,
    ReconciliationResult,
    RelationFinding,
    SourceCitation,
)
from mystery_atlas_analyzer.model_adapters import ModelResponseError, StaticModelAdapter
from mystery_atlas_analyzer.recovery import HEARTBEAT_EXPIRED, claim_queued, reserve_recoveries
from mystery_atlas_analyzer.repository import SQLAlchemyAnalysisRepository
from mystery_atlas_analyzer.runner import run_analysis_job
from mystery_atlas_analyzer.settings import AnalyzerSettings
from sqlalchemy import (
    Column,
    DateTime,
    MetaData,
    String,
    Table,
    create_engine,
    func,
    select,
)
from sqlalchemy.orm import Session

from mystery_atlas_api import analysis_dispatch
from mystery_atlas_api.config import Settings as ApiSettings
from mystery_atlas_api.database import Base
from mystery_atlas_api.models import (
    AnalysisJob,
    BookImport,
    CaseRecord,
    Chapter,
    ChapterSnapshot,
    Claim,
    Edition,
    Evidence,
    Person,
    PersonAlias,
    PersonRelation,
    User,
    Work,
)


def settings(database_url: str) -> AnalyzerSettings:
    return AnalyzerSettings(
        database_url=database_url,
        ai_provider="openai-compatible",
        ai_base_url="https://unused.test/v1",
        ai_api_key="",
        reading_model="test-reading",
        truth_model="test-truth",
        timeout_seconds=1,
        max_chunk_chars=12_000,
        chunk_overlap_chars=500,
        chapters_per_batch=6,
    )


@pytest.fixture
def local_tmp_path() -> Path:
    root = Path.cwd() / ".test-tmp"
    root.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root, ignore_cleanup_errors=True) as path:
        yield Path(path)


@pytest.fixture
def resumable_job(local_tmp_path: Path) -> tuple[object, str, str, str]:
    database_path = local_tmp_path / "resumable-analysis.db"
    database_url = f"sqlite:///{database_path.as_posix()}"
    engine = create_engine(database_url)
    Base.metadata.create_all(engine)
    excerpt = "Nora found the blue thread beside the locked window."

    with Session(engine) as session:
        user = User(
            email="resume-runner@example.test",
            password_hash="unused",
            display_name="Resume Runner",
        )
        session.add(user)
        session.flush()
        work = Work(
            slug="resume-runner-book",
            title="Resume Runner Book",
            author="A. Writer",
            visibility="private",
            owner_id=user.id,
            maintainer_id=user.id,
            status="analyzing",
        )
        session.add(work)
        session.flush()
        edition = Edition(
            work_id=work.id,
            title=work.title,
            source_format="txt",
            visibility="private",
            maintainer_id=user.id,
        )
        session.add(edition)
        session.flush()
        session.add(
            Chapter(
                edition_id=edition.id,
                number=1,
                title="The Window",
                source_locator={"format": "txt", "start_char": 0},
            )
        )
        session.add(
            BookImport(
                user_id=user.id,
                original_name="resume-runner.txt",
                stored_path=str(local_tmp_path / "resume-runner.txt"),
                source_format="txt",
                size_bytes=100,
                content_hash="b" * 64,
                status="completed",
                stage="ready_for_analysis",
                work_id=work.id,
                edition_id=edition.id,
                chapters=[
                    {
                        "number": 1,
                        "title": "The Window",
                        "text": f"At midnight, {excerpt} Nora wrote it down.",
                        "characters": 100,
                        "source_locator": {"format": "txt", "start_char": 0},
                    }
                ],
            )
        )
        job = AnalysisJob(
            work_id=work.id,
            edition_id=edition.id,
            track="full",
            stage="source_validation",
            status="queued",
        )
        session.add(job)
        session.commit()
        job_id = job.id

    yield engine, database_url, job_id, excerpt
    engine.dispose()


def resumable_outputs(
    excerpt: str,
) -> tuple[ChapterAnalysis, PartSynthesis, BookSynthesis, ReconciliationResult]:
    citation = SourceCitation(chapter=1, excerpt=excerpt)
    claim = ClaimFinding(
        statement="The blue thread was found beside the window.",
        kind="author_explicit",
        status="confirmed",
        confidence=0.95,
        introduced_chapter=1,
        citations=[citation],
    )
    chapter = ChapterAnalysis(
        chapter_number=1,
        chapter_title="The Window",
        summary="Nora finds a physical clue.",
        claims=[claim],
    )
    part = PartSynthesis(
        chapter_numbers=[1],
        summary="A physical clue challenges the account.",
        claims=[claim],
    )
    synthesis = BookSynthesis(
        overview="The investigation depends on physical evidence.",
        claims=[claim],
    )
    reconciliation = ReconciliationResult(final_claims=[claim])
    return chapter, part, synthesis, reconciliation


def test_runner_resumes_a_persisted_book_synthesis_checkpoint(
    resumable_job: tuple[object, str, str, str],
) -> None:
    engine, database_url, job_id, excerpt = resumable_job
    chapter, part, synthesis, _reconciliation = resumable_outputs(excerpt)
    with Session(engine) as session:
        job = session.get(AnalysisJob, job_id)
        assert job is not None
        job.status = "failed"
        job.stage = "book_synthesis"
        job.progress = 65
        job.result_summary = {
            "checkpoint": AnalysisCheckpoint(
                chapters=[chapter],
                parts=[part],
            ).model_dump(mode="json")
        }
        session.commit()

    adapter = StaticModelAdapter(
        {
            "book_claim_merge": ClaimMergeResult(),
            "book_editorial": BookEditorial(
                overview=synthesis.overview,
            ),
            "book_claim_audit": ClaimAuditResult(),
        }
    )
    repository = SQLAlchemyAnalysisRepository(engine=engine)

    result = run_analysis_job(
        job_id,
        settings=settings(database_url),
        adapter=adapter,
        repository=repository,
    )

    assert result["status"] == "completed"
    assert adapter.calls == [
        "book_claim_merge",
        "book_editorial",
        "book_claim_audit",
    ]


def test_runner_persists_the_real_failure_stage_and_latest_checkpoint(
    resumable_job: tuple[object, str, str, str],
) -> None:
    engine, database_url, job_id, excerpt = resumable_job
    chapter, part, _, _ = resumable_outputs(excerpt)
    adapter = StaticModelAdapter(
        {
            "segment_analysis": chapter,
            "part_synthesis": part,
        }
    )
    repository = SQLAlchemyAnalysisRepository(engine=engine)

    with pytest.raises(ModelResponseError):
        run_analysis_job(
            job_id,
            settings=settings(database_url),
            adapter=adapter,
            repository=repository,
        )

    with Session(engine) as session:
        saved_job = session.get(AnalysisJob, job_id)
        assert saved_job is not None
        assert saved_job.status == "failed"
        assert saved_job.stage == "book_synthesis"
        assert saved_job.progress == 65
        assert saved_job.stage_detail == "1 parts verified; merging whole-book claims"
        checkpoint = AnalysisCheckpoint.model_validate(
            saved_job.result_summary["checkpoint"]
        )
        assert checkpoint.parts == [part]


def test_runner_does_not_repeat_a_failed_stage_outside_the_adapter(
    resumable_job: tuple[object, str, str, str],
) -> None:
    engine, database_url, job_id, excerpt = resumable_job
    chapter, part, synthesis, _reconciliation = resumable_outputs(excerpt)

    class FailBookSynthesisOnce:
        def __init__(self) -> None:
            self.calls: list[str] = []
            self.book_attempts = 0

        def generate(
            self,
            *,
            task,
            system,
            prompt,
            response_model,
            model,
            temperature=0.1,
        ):
            del system, prompt, response_model, model, temperature
            self.calls.append(task)
            if task == "segment_analysis":
                return chapter
            if task == "part_synthesis":
                return part
            if task == "book_claim_merge":
                self.book_attempts += 1
                if self.book_attempts == 1:
                    raise ModelResponseError("temporary book synthesis failure")
                return ClaimMergeResult()
            if task == "book_editorial":
                return BookEditorial(overview=synthesis.overview)
            if task == "book_claim_audit":
                return ClaimAuditResult()
            raise AssertionError(f"unexpected task: {task}")

    adapter = FailBookSynthesisOnce()
    repository = SQLAlchemyAnalysisRepository(engine=engine)

    with pytest.raises(ModelResponseError):
        run_analysis_job(
            job_id,
            settings=settings(database_url),
            adapter=adapter,
            repository=repository,
        )

    assert adapter.calls == [
        "segment_analysis",
        "part_synthesis",
        "book_claim_merge",
    ]


def test_repository_records_ai_request_heartbeat_metadata(
    resumable_job: tuple[object, str, str, str],
) -> None:
    engine, _, job_id, _ = resumable_job
    repository = SQLAlchemyAnalysisRepository(engine=engine)

    assert hasattr(repository, "heartbeat_job")
    repository.heartbeat_job(
        job_id,
        call_id="call-123",
        task="book_editorial",
        response_chars=12_345,
        content_idle_seconds=7,
    )

    with Session(engine) as session:
        job = session.get(AnalysisJob, job_id)
        assert job is not None
        assert job.heartbeat_at is not None
        assert job.current_call_id == "call-123"
        assert job.stage_detail == "book_editorial"
        assert job.response_chars == 12_345
        assert job.content_idle_seconds == 7


def test_repository_heartbeat_is_best_effort_before_heartbeat_migration(
    local_tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    database_path = local_tmp_path / "pre-heartbeat-migration.db"
    engine = create_engine(f"sqlite:///{database_path.as_posix()}")
    metadata = MetaData()
    jobs = Table(
        "analysis_jobs",
        metadata,
        Column("id", String(36), primary_key=True),
        Column("updated_at", DateTime(timezone=True)),
    )
    metadata.create_all(engine)
    with engine.begin() as connection:
        connection.execute(jobs.insert().values(id="legacy-job"))

    monkeypatch.setattr(
        SQLAlchemyAnalysisRepository,
        "REQUIRED_TABLES",
        {"analysis_jobs"},
    )
    repository = SQLAlchemyAnalysisRepository(engine=engine)

    repository.heartbeat_job(
        "legacy-job",
        call_id="call-legacy",
        task="segment_analysis",
        response_chars=512,
        content_idle_seconds=3,
    )

    with engine.connect() as connection:
        updated_at = connection.execute(
            select(jobs.c.updated_at).where(jobs.c.id == "legacy-job")
        ).scalar_one()
    assert updated_at is not None


def test_stale_running_jobs_are_requeued_once_without_losing_their_stage(
    resumable_job: tuple[object, str, str, str],
) -> None:
    engine, _, job_id, _ = resumable_job
    now = datetime.now(UTC)
    with Session(engine) as session:
        stale = session.get(AnalysisJob, job_id)
        assert stale is not None
        stale.status = "running"
        stale.stage = "book_synthesis"
        stale.progress = 70
        stale.result_summary = {"checkpoint": {"calls": [{"model": "old"}]}}
        stale.current_call_id = "expired"
        stale.heartbeat_at = now - timedelta(minutes=6)
        fresh = AnalysisJob(
            work_id=stale.work_id,
            edition_id=stale.edition_id,
            track="full",
            status="running",
            stage="segment_analysis",
            progress=20,
            heartbeat_at=now - timedelta(minutes=1),
        )
        session.add(fresh)
        session.commit()
        fresh_id = fresh.id

    assert reserve_recoveries(engine, now=now) == [job_id]
    assert reserve_recoveries(engine, now=now, worker_start=True) == []
    with Session(engine) as session:
        stale = session.get(AnalysisJob, job_id)
        fresh = session.get(AnalysisJob, fresh_id)
        assert stale is not None
        assert fresh is not None
        assert stale.status == "queued"
        assert stale.stage == "book_synthesis"
        assert stale.progress == 70
        assert stale.error is None
        assert stale.heartbeat_at is None and stale.current_call_id is None
        assert stale.result_summary == {"checkpoint": {"calls": [{"model": "old"}]}}
        assert fresh.status == "running"


def test_scheduling_a_retry_clears_stale_runtime_telemetry() -> None:
    stale_heartbeat = datetime.now(UTC) - timedelta(minutes=10)
    job = AnalysisJob(
        id="retry-job",
        work_id="work-id",
        edition_id="edition-id",
        track="full",
        status="failed",
        stage="chapter_synthesis",
        progress=43,
        error="analysis worker heartbeat expired",
        heartbeat_at=stale_heartbeat,
        current_call_id="stale-call",
        response_chars=12_345,
        content_idle_seconds=42,
    )

    status = analysis_dispatch.schedule_analysis(
        job,
        BackgroundTasks(),
        ApiSettings(
            ai_base_url="https://unused.test/v1",
            ai_reading_model="test-model",
            analysis_execution="celery",
        ),
        resume=True,
    )

    assert status == "queued"
    assert job.heartbeat_at is None
    assert job.current_call_id is None
    assert job.response_chars == 0
    assert job.content_idle_seconds == 0


def test_stale_analysis_watchdog_runs_and_can_be_stopped(monkeypatch) -> None:
    called = Event()
    monkeypatch.setattr(
        analysis_dispatch,
        "recover_stale_running_analyses",
        lambda: called.set() or 0,
        raising=False,
    )

    assert hasattr(analysis_dispatch, "start_stale_analysis_watchdog")
    stop = analysis_dispatch.start_stale_analysis_watchdog(
        interval_seconds=0.01
    )
    try:
        assert called.wait(timeout=0.5)
    finally:
        stop()


def test_runner_persists_a_complete_analysis(local_tmp_path: Path) -> None:
    database_path = local_tmp_path / "analysis.db"
    database_url = f"sqlite:///{database_path.as_posix()}"
    engine = create_engine(database_url)
    Base.metadata.create_all(engine)

    excerpt = "Nora found the blue thread beside the locked window."
    citation = SourceCitation(chapter=1, excerpt=excerpt)
    claim = ClaimFinding(
        statement="The blue thread was found beside the window.",
        kind="author_explicit",
        status="confirmed",
        confidence=0.95,
        introduced_chapter=1,
        citations=[citation],
    )
    chapter_analysis = ChapterAnalysis(
        chapter_number=1,
        chapter_title="The Window",
        summary="Nora finds a physical clue.",
        evidence=[
            EvidenceFinding(
                title="Blue thread",
                summary="A thread lies beside the locked window.",
                citation=citation,
            )
        ],
        people=[
            PersonFinding(
                name="Nora",
                aliases=["N. Vale"],
                role="investigator",
                first_chapter=1,
                citations=[citation],
            ),
            PersonFinding(
                name="Eli",
                role="witness",
                first_chapter=1,
                citations=[citation],
            ),
        ],
        relations=[
            RelationFinding(
                source="Nora",
                target="Eli",
                label="questions",
                kind="investigation",
                status="confirmed",
                first_chapter=1,
                citations=[citation],
            )
        ],
        claims=[claim],
    )
    adapter = StaticModelAdapter(
        {
            "segment_analysis": chapter_analysis,
            "part_synthesis": PartSynthesis(
                chapter_numbers=[1],
                summary="A physical clue challenges the locked-room account.",
                claims=[claim],
            ),
            "book_claim_merge": ClaimMergeResult(),
            "book_editorial": BookEditorial(
                overview="The investigation relies on checking physical evidence.",
                core_ideas=["Physical evidence can contradict testimony."],
                mysteries=["Who placed the blue thread beside the window?"],
            ),
            "book_claim_audit": ClaimAuditResult(),
        }
    )

    with Session(engine) as session:
        user = User(
            email="runner@example.test",
            password_hash="unused",
            display_name="Runner",
        )
        session.add(user)
        session.flush()
        work = Work(
            slug="runner-book",
            title="Runner Book",
            author="A. Writer",
            visibility="private",
            owner_id=user.id,
            maintainer_id=user.id,
            status="analyzing",
        )
        session.add(work)
        session.flush()
        edition = Edition(
            work_id=work.id,
            title=work.title,
            source_format="txt",
            visibility="private",
            maintainer_id=user.id,
        )
        session.add(edition)
        session.flush()
        session.add(
            Chapter(
                edition_id=edition.id,
                number=1,
                title="The Window",
                source_locator={"format": "txt", "start_char": 0},
            )
        )
        book_import = BookImport(
            user_id=user.id,
            original_name="runner.txt",
            stored_path=str(local_tmp_path / "runner.txt"),
            source_format="txt",
            size_bytes=100,
            content_hash="a" * 64,
            status="completed",
            stage="ready_for_analysis",
            work_id=work.id,
            edition_id=edition.id,
            chapters=[
                {
                    "number": 1,
                    "title": "The Window",
                    "text": f"At midnight, {excerpt} Nora wrote it down.",
                    "characters": 100,
                    "source_locator": {
                        "format": "txt",
                        "start_char": 0,
                    },
                }
            ],
        )
        session.add(book_import)
        session.add_all(
            [
                Person(
                    work_id=work.id,
                    canonical_name="Preface Author",
                    role="foreword contributor",
                    first_chapter=1,
                ),
                Evidence(
                    work_id=work.id,
                    first_chapter=1,
                    title="Foreword evidence",
                    summary="This evidence came from front matter.",
                    source_type="text",
                    status="confirmed",
                ),
                ChapterSnapshot(
                    work_id=work.id,
                    chapter=9,
                    graph_payload={},
                    timeline_payload=[],
                    summary="A stale front-matter snapshot.",
                ),
            ]
        )
        job = AnalysisJob(
            work_id=work.id,
            edition_id=edition.id,
            track="full",
            stage="source_validation",
            status="queued",
        )
        session.add(job)
        session.commit()
        job_id = job.id

    repository = SQLAlchemyAnalysisRepository(engine=engine)
    result = run_analysis_job(
        job_id,
        settings=settings(database_url),
        adapter=adapter,
        repository=repository,
    )

    assert result["status"] == "completed"
    with Session(engine) as session:
        saved_job = session.get(AnalysisJob, job_id)
        assert saved_job is not None
        assert saved_job.status == "completed"
        assert saved_job.progress == 100
        assert saved_job.result_summary["audit"]["coverage"] == 1
        assert session.scalar(select(func.count()).select_from(Evidence)) == 1
        assert session.scalar(select(func.count()).select_from(Claim)) == 1
        assert session.scalar(select(func.count()).select_from(ChapterSnapshot)) == 1
        assert session.scalar(select(func.count()).select_from(Person)) == 2
        assert session.scalar(select(func.count()).select_from(PersonAlias)) == 1
        assert session.scalar(select(func.count()).select_from(PersonRelation)) == 1
        assert session.scalar(select(func.count()).select_from(CaseRecord)) == 1
        assert session.scalar(
            select(func.count())
            .select_from(Person)
            .where(Person.canonical_name == "Preface Author")
        ) == 0
        assert session.scalar(
            select(func.count())
            .select_from(Evidence)
            .where(Evidence.title == "Foreword evidence")
        ) == 0
        assert session.scalar(
            select(func.count())
            .select_from(ChapterSnapshot)
            .where(ChapterSnapshot.chapter == 9)
        ) == 0
    repository.engine.dispose()
    engine.dispose()


def test_recover_only_orphaned_heartbeat_failures_and_repair_lost_publish(resumable_job):
    engine, url, job_id, _ = resumable_job
    now = datetime.now(UTC)
    with Session(engine) as session:
        job = session.get(AnalysisJob, job_id)
        job.status = "failed"
        job.error = HEARTBEAT_EXPIRED
        job.result_summary = {"checkpoint": {"parts": []}}
        session.commit()
    assert reserve_recoveries(engine, now=now) == [job_id]
    assert reserve_recoveries(engine, now=now + timedelta(minutes=1)) == []
    assert reserve_recoveries(engine, now=now + timedelta(minutes=6)) == [job_id]
    with claim_queued(url, job_id) as claimed:
        assert claimed
        with claim_queued(url, job_id) as duplicate:
            assert not duplicate
    with Session(engine) as session:
        job = session.get(AnalysisJob, job_id)
        for status, error in [
            ("failed", "HTTP 403"),
            ("failed", "model output invalid"),
            ("completed", None),
            ("waiting_structure_review", None),
        ]:
            job.status = status
            job.error = error
            session.commit()
            assert reserve_recoveries(engine, worker_start=True, include_waiting=True) == []
            with claim_queued(url, job_id) as duplicate:
                assert not duplicate


def test_recovery_excludes_old_jobs_with_newer_attempt(resumable_job):
    engine, _, job_id, _ = resumable_job
    with Session(engine) as session:
        old = session.get(AnalysisJob, job_id)
        old.status = "failed"
        old.error = HEARTBEAT_EXPIRED
        session.add(AnalysisJob(
            work_id=old.work_id, edition_id=old.edition_id, track=old.track,
            status="completed", stage="ready", created_at=datetime.now(UTC) + timedelta(seconds=1),
        ))
        session.commit()
    assert reserve_recoveries(engine, worker_start=True) == []


def test_api_and_worker_start_republish_lost_queue_only_once(resumable_job):
    engine, _, job_id, _ = resumable_job
    assert reserve_recoveries(engine, include_waiting=True) == [job_id]
    assert reserve_recoveries(engine, worker_start=True) == []
    assert reserve_recoveries(engine, include_waiting=True) == []


def test_error_before_runner_does_not_create_an_infinite_recovery_loop(resumable_job):
    engine, url, job_id, _ = resumable_job
    with pytest.raises(ValueError, match="invalid checkpoint"):
        with claim_queued(url, job_id) as claimed:
            assert claimed
            raise ValueError("invalid checkpoint")
    with Session(engine) as session:
        assert session.get(AnalysisJob, job_id).status == "failed"
    assert reserve_recoveries(engine, worker_start=True) == []


def test_incremental_checkpoint_round_trip_and_missing_row(resumable_job):
    from mystery_atlas_analyzer.contracts import ChapterWorkCheckpoint

    from mystery_atlas_api.analysis_retry import can_retry_from_checkpoint
    from mystery_atlas_api.models import AnalysisCheckpointItem

    engine, _, job_id, excerpt = resumable_job
    repo = SQLAlchemyAnalysisRepository(engine=engine)
    ch, part, _, _ = resumable_outputs(excerpt)
    cp = AnalysisCheckpoint(
        chapters=[ch.model_copy(update={"chapter_number": n}) for n in range(1, 129)],
        engine_key="source-v1:example",
        chapter_work={"129": ChapterWorkCheckpoint(source_fingerprint="x")},
        part_batches={"a": part},
        calls=[{"model":"a"}],
    )
    repo.save_checkpoint(job_id, cp)
    changed = cp.model_copy(update={
        "chapter_work": {}, "part_batches":{"a":part, "b":part},
        "calls":[*cp.calls, {"model":"b"}],
        "claim_merge_batches": {"new":ClaimMergeResult()},
        "part_splits":{"previous"}, "elapsed_ms":10,
    })
    repo.save_checkpoint(job_id, changed)
    assert SQLAlchemyAnalysisRepository(engine=engine).load_job(job_id).checkpoint == changed
    with Session(engine) as session:
        job=session.get(AnalysisJob,job_id)
        assert job.result_summary["checkpoint"]["item_counts"]["chapters"] == 128
        job.status="failed"
        job.stage="full_book_reconciliation"
        assert can_retry_from_checkpoint(job)
        row=session.get(AnalysisCheckpointItem,(job_id,"chapters","2"))
        session.delete(row)
        session.commit()
    with pytest.raises(ValueError,match="缺失"):
        repo.load_job(job_id)


def test_job_reservation_survives_reload_and_expired_personal_key_stops_before_network(resumable_job,monkeypatch):
    from mystery_atlas_analyzer.points import reserve,wallet,Meter,PointEntry
    from mystery_atlas_analyzer.book_budget import BudgetError
    engine,url,job_id,_=resumable_job
    with Session(engine) as db,db.begin():
        w=wallet(db,"one",verified=True)
        w.secret="sealed"
        w.personal=True
        w.key_version="original"
        token=reserve(db,w,"book","试读",700,reference=job_id)
    Meter(engine,token).add({"prompt_tokens":2000,"completion_tokens":0,"estimated_cny":.004})
    with Session(engine) as db,db.begin():
        w=wallet(db,"one")
        assert w.free==3000
        w.personal=False
        assert db.get(PointEntry,token).units==100000
    monkeypatch.setattr("mystery_atlas_analyzer.model_adapters.urlopen",
                        lambda *_a, **_k: pytest.fail("unexpected model request"))
    with pytest.raises(BudgetError,match="密钥"):
        run_analysis_job(job_id,settings=settings(url))
    with Session(engine) as db:
        assert db.get(PointEntry,token).state=="released"
        assert db.get(AnalysisJob,job_id).status=="failed"


def test_runner_settles_with_persisted_report(resumable_job):
    from mystery_atlas_analyzer.points import reserve,wallet,Meter,PointEntry
    from mystery_atlas_analyzer.model_adapters import StaticModelAdapter
    engine,url,job_id,excerpt=resumable_job
    with Session(engine) as db,db.begin():
        token=reserve(db,wallet(db,"one",verified=True),"book","试读",400,reference=job_id)
    meter=Meter(engine,token)
    for _ in range(2):
        meter.add({"prompt_tokens":1000,"completion_tokens":0,"estimated_cny":.002})
    chapter,part,synthesis,_=resumable_outputs(excerpt)
    with Session(engine) as db,db.begin():
        job=db.get(AnalysisJob,job_id)
        job.result_summary={"checkpoint":AnalysisCheckpoint(chapters=[chapter],parts=[part]).model_dump(mode="json")}
    adapter=StaticModelAdapter({"book_claim_merge":ClaimMergeResult(),"book_editorial":BookEditorial(
        overview=synthesis.overview),"book_claim_audit":ClaimAuditResult()})
    run_analysis_job(job_id,settings=settings(url),adapter=adapter)
    with Session(engine) as db:
        assert db.get(PointEntry,token).charged==1
        assert wallet(db,"one").free==2999
