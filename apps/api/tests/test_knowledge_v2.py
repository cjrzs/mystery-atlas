from uuid import uuid4

import pytest
from fastapi import BackgroundTasks, HTTPException
from mystery_atlas_analyzer.contracts import (
    BookAnalysis,
    BookSynthesis,
    CaseFact,
    ChapterAnalysis,
    ClaimFinding,
    EvidenceAudit,
    PersonFinding,
    ReconciliationResult,
    SourceCitation,
)
from mystery_atlas_analyzer.repository import SQLAlchemyAnalysisRepository
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from mystery_atlas_api.analysis_views import workbench_analysis
from mystery_atlas_api.database import Base
from mystery_atlas_api.knowledge import graph_data
from mystery_atlas_api.models import AnalysisJob, BookImport, Chapter, Claim, Edition, User, Work
from mystery_atlas_api.routers.analysis import reanalyze_completed


@pytest.mark.parametrize(
    "verdict,copy",
    [("unsupported", False), ("unsupported", True), ("uncertain", True), ("confirmed", True)],
)
def test_audited_database_graph_and_reanalysis(tmp_path, verdict, copy):
    engine = create_engine(f"sqlite:///{tmp_path}/archive.db")
    Base.metadata.create_all(engine)
    with Session(engine, expire_on_commit=False) as s:
        owner = User(
            id="owner", email="owner@example.invalid", password_hash="unused", display_name="Owner"
        )
        outsider = User(
            id="visitor",
            email="visitor@example.invalid",
            password_hash="unused",
            display_name="Visitor",
        )
        work = Work(id="w", slug="archive", title="迷案", author="A", owner_id="owner")
        edition = Edition(id="e", work_id="w", title="谜案", source_format="txt")
        job = AnalysisJob(
            id="j", work_id="w", edition_id="e", stage="persistence", status="running", track="full"
        )
        source = BookImport(
            user_id="owner",
            work_id="w",
            edition_id="e",
            original_name="book.txt",
            stored_path=str(uuid4()),
            source_format="txt",
            size_bytes=10,
            content_hash="a" * 64,
            chapters=[{"number": 1, "text": "甲"}, {"number": 2, "text": "乙"}],
        )
        s.add_all(
            [
                owner,
                outsider,
                work,
                edition,
                job,
                source,
                Chapter(edition_id="e", number=1, title="开端"),
                Chapter(edition_id="e", number=2, title="尾声"),
            ]
        )
        s.commit()
        ref = SourceCitation(chapter=1, excerpt="甲", start_char=0, end_char=1, verified=True)
        claim = ClaimFinding(
            statement="甲是目击者",
            kind="author_explicit",
            status="confirmed",
            introduced_chapter=1,
            confidence=0.99,
            citations=[ref],
        )
        review = (
            ReconciliationResult(unsupported_claims=[claim.statement])
            if verdict == "unsupported"
            else ReconciliationResult(
                final_claims=[claim.model_copy(update={"status": verdict, "confidence": 0.3})]
            )
        )
        report = BookAnalysis(
            schema_version="2.0",
            work_id="w",
            edition_id="e",
            title="迷案",
            author="A",
            chapters=[
                ChapterAnalysis(
                    chapter_number=1,
                    chapter_title="开端",
                    summary="甲",
                    claims=[claim] if copy else [],
                    people=[PersonFinding(name="甲", first_chapter=1, citations=[ref])],
                ),
                ChapterAnalysis(
                    chapter_number=2,
                    chapter_title="尾声",
                    summary="乙",
                    people=[
                        PersonFinding(
                            name="甲", first_chapter=1, aliases=["乙"], description="隐藏身份"
                        )
                    ],
                ),
            ],
            investigation=[
                CaseFact(kind="clue", title="秘密", detail="尾声", people=["甲"], citations=[ref]),
                CaseFact(
                    kind="truth",
                    title="揭晓",
                    detail="结局",
                    people=["甲"],
                    premises=["秘密"],
                    citations=[ref],
                ),
            ],
            synthesis=BookSynthesis(overview="简介", claims=[claim]),
            reconciliation=review,
            audit=EvidenceAudit(),
        )
        SQLAlchemyAnalysisRepository(engine=engine).persist_report("j", report)
        s.expire_all()
        assert list(s.scalars(select(Claim.status))) == (
            [] if verdict == "unsupported" else [verdict]
        )
        first = workbench_analysis(work, 1, s, user=outsider)
        assert not first.can_reanalyze
        assert (
            "秘密" not in first.graph.model_dump_json()
            and "隐藏身份" not in first.graph.model_dump_json()
        )
        final = workbench_analysis(work, 2, s, user=owner)
        assert final.can_reanalyze
        assert [node.name for node in final.graph.nodes] == ["甲"]
        assert not final.graph.edges
        assert set(final.graph.nodes[0].model_dump()) == {
            "id",
            "name",
            "role",
            "group",
            "first_chapter",
            "description",
        }
        stored = s.get(AnalysisJob, "j").result_summary["knowledge_graph"]
        assert graph_data(work, 2, s).model_dump(mode="json") == stored
        assert any(e.kind == "premise" for e in graph_data(work, 2, s).edges)
        assert "隐藏身份" in graph_data(work, 2, s).model_dump_json()
        early = graph_data(work, 1, s)
        assert "隐藏身份" not in early.model_dump_json() and "秘密" not in early.model_dump_json()
        assert all(item.category == "person" for item in early.nodes)
        assert "秘密" not in final.graph.model_dump_json()
        with pytest.raises(HTTPException) as denied:
            reanalyze_completed("j", BackgroundTasks(), outsider, s)
        assert denied.value.status_code == 403
        new = reanalyze_completed("j", BackgroundTasks(), owner, s)
        assert new.id != "j" and not new.result_summary
        assert workbench_analysis(work, 2, s, user=owner).graph == final.graph
        with pytest.raises(HTTPException) as stale:
            reanalyze_completed("j", BackgroundTasks(), owner, s)
        assert stale.value.status_code == 409
