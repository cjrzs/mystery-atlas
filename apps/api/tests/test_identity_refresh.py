import pytest
from fastapi import BackgroundTasks, HTTPException
from mystery_atlas_analyzer.contracts import (
    BookAnalysis,
    BookSynthesis,
    ChapterAnalysis,
    EvidenceAudit,
    PersonFinding,
    ReconciliationResult,
    RelationFinding,
    SourceCitation,
)
from mystery_atlas_analyzer.identities import Review
from mystery_atlas_analyzer.repository import SQLAlchemyAnalysisRepository
from mystery_atlas_analyzer.runner import run_identity_refresh_job
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from mystery_atlas_api.analysis_views import workbench_analysis
from mystery_atlas_api.database import Base
from mystery_atlas_api.knowledge import graph_data
from mystery_atlas_api.models import AnalysisJob, Edition, Person, PersonAlias, User, Work
from mystery_atlas_api.routers.analysis import refresh_completed_identities


def test_refresh_reuses_chapters_and_replaces_graph_atomically(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path}/identity.db")
    Base.metadata.create_all(engine)
    repo = SQLAlchemyAnalysisRepository(engine=engine)
    with Session(engine, expire_on_commit=False) as db:
        owner = User(id="owner", email="a@example.com", password_hash="x", display_name="A")
        visitor = User(id="visitor", email="b@example.com", password_hash="x", display_name="B")
        work = Work(id="w", slug="test", title="推理", author="A", owner_id="owner")
        edition = Edition(id="e", work_id="w", title="推理", source_format="txt")
        job = AnalysisJob(id="j", work_id="w", edition_id="e", track="full", stage="persistence")
        db.add_all([owner, visitor, work, edition, job])
        db.commit()

        def person(n, name):
            return PersonFinding(
                name=name,
                first_chapter=1,
                citations=[SourceCitation(chapter=n, excerpt=name + "赶到现场", verified=True)],
            )

        report = BookAnalysis(
            work_id="w",
            edition_id="e",
            title="推理",
            author="A",
            chapters=[
                ChapterAnalysis(
                    chapter_number=1,
                    chapter_title="起",
                    summary="开端",
                    people=[person(1, "方舟"), person(1, "赵明")],
                    relations=[
                        RelationFinding(source="方舟", target="赵明", label="问询", first_chapter=1)
                    ],
                ),
                ChapterAnalysis(
                    chapter_number=2,
                    chapter_title="承",
                    summary="经过",
                    people=[person(2, "陈方舟")],
                ),
            ],
            synthesis=BookSynthesis(overview="简介"),
            reconciliation=ReconciliationResult(),
            audit=EvidenceAudit(),
        )
        repo.persist_report("j", report)
        db.expire_all()
        original = job.result_summary
        with pytest.raises(HTTPException) as denied:
            refresh_completed_identities("j", BackgroundTasks(), visitor, db)
        assert denied.value.status_code == 403

        def start():
            bg = BackgroundTasks()
            refresh_completed_identities("j", bg, owner, db)
            return bg.tasks[0].args[1]

        class Adapter:
            def generate(self, **options):
                assert options["task"] == "identity_review"
                return Review(decisions=[{"number": 0, "decision": "same"}])

        token = start()
        with pytest.raises(HTTPException) as duplicate:
            start()
        assert duplicate.value.status_code == 409
        db.rollback()
        with monkeypatch.context() as m:

            def fail(*args):
                raise RuntimeError("模拟快照写入失败")

            m.setattr(repo, "_snapshot_cast", fail)
            with pytest.raises(RuntimeError, match="快照"):
                run_identity_refresh_job("j", token, repository=repo, adapter=Adapter())
        db.expire_all()
        assert (
            job.status == "completed"
            and job.result_summary["identity_refresh"]["status"] == "failed"
        )
        assert job.result_summary["knowledge_graph"] == original["knowledge_graph"]
        assert len(list(db.scalars(select(Person)))) == 3
        for _ in range(2):
            token = start()
            run_identity_refresh_job("j", token, repository=repo, adapter=Adapter())
            db.expire_all()
            assert job.result_summary["chapters"] == original["chapters"]
            assert len(list(db.scalars(select(Person)))) == 2
            assert db.scalar(select(PersonAlias)).merge_reveal_chapter == 2
            final = workbench_analysis(work, 2, db, user=owner)
            assert final.identity_status == "completed"
            assert len(final.graph.nodes) == 2 and len(final.graph.edges) == 1
            assert final.person_aliases[final.graph.edges[0].source] == ["方舟"]
            early = workbench_analysis(work, 1, db, user=visitor)
            assert not early.can_refresh_identities
            assert "陈方舟" not in early.model_dump_json()
            assert "陈方舟" not in graph_data(work, 1, db).model_dump_json()
            assert len(graph_data(work, 2, db).nodes) == 2
        db.add(AnalysisJob(id="later", work_id="w", edition_id="e", track="full", stage="queued"))
        db.commit()
        with pytest.raises(HTTPException) as stale:
            start()
        assert stale.value.status_code == 409
