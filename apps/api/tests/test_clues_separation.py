from uuid import uuid4

import pytest
from fastapi import BackgroundTasks, HTTPException
from mystery_atlas_analyzer.clues import citation_id_for
from mystery_atlas_analyzer.contracts import (
    BookAnalysis,
    BookSynthesis,
    ChapterAnalysis,
    ClaimFinding,
    ClueCandidateDecision,
    ClueExtractionResult,
    ClueFinding,
    ClueLifecycleStep,
    EvidenceAudit,
    EvidenceFinding,
    PersonFinding,
    ReconciliationResult,
    RelationFinding,
    SourceCitation,
)
from mystery_atlas_analyzer.model_adapters import StaticModelAdapter
from mystery_atlas_analyzer.repository import SQLAlchemyAnalysisRepository
from mystery_atlas_analyzer.runner import run_clue_refresh_job
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from mystery_atlas_api.analysis_views import count_work_clues, workbench_analysis
from mystery_atlas_api.database import Base
from mystery_atlas_api.knowledge import graph_data
from mystery_atlas_api.models import (
    AnalysisJob,
    Chapter,
    ClaimEvidence,
    Edition,
    Evidence,
    PersonRelation,
    User,
    Work,
)
from mystery_atlas_api.routers.analysis import refresh_completed_clues


def test_evidence_and_clues_separation_and_historical_refresh(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path}/clues.db")
    Base.metadata.create_all(engine)

    c1 = SourceCitation(
        chapter=1,
        excerpt="维拉·克莱索恩上学期在学校里忙得精疲力尽。",
        start_char=0,
        end_char=21,
        verified=True,
    )
    c2 = SourceCitation(
        chapter=3,
        excerpt="她声称从未见过欧文，但信件显示早有联系。",
        start_char=0,
        end_char=19,
        verified=True,
    )
    ev_id1, ev_id2 = citation_id_for(c1), citation_id_for(c2)

    with Session(engine, expire_on_commit=False) as s:
        owner = User(
            id="u-owner",
            email="owner@example.invalid",
            password_hash="unused",
            display_name="Owner",
        )
        outsider = User(
            id="u-visitor",
            email="visitor@example.invalid",
            password_hash="unused",
            display_name="Visitor",
        )
        work = Work(id="w-1", slug="island-test", title="孤岛测试", author="测试", owner_id="u-owner")
        edition = Edition(id="e-1", work_id="w-1", title="版本一", source_format="txt")
        job = AnalysisJob(
            id="j-1",
            work_id="w-1",
            edition_id="e-1",
            stage="persistence",
            status="running",
            track="full",
        )
        s.add_all(
            [
                owner,
                outsider,
                work,
                edition,
                job,
                Chapter(edition_id="e-1", number=1, title="第一章"),
                Chapter(edition_id="e-1", number=2, title="第二章"),
                Chapter(edition_id="e-1", number=3, title="第三章"),
            ]
        )
        s.commit()

        # Simulate a legacy v1.0 report with raw citation noise and zero distilled clues
        legacy_report = BookAnalysis(
            schema_version="1.0",
            work_id="w-1",
            edition_id="e-1",
            title="孤岛测试",
            author="测试",
            chapters=[
                ChapterAnalysis(
                    chapter_number=1,
                    chapter_title="第一章",
                    summary="开端",
                    people=[
                        PersonFinding(name="维拉·克莱索恩", first_chapter=1, citations=[c1]),
                        PersonFinding(name="欧文", first_chapter=1, citations=[c1]),
                    ],
                    relations=[
                        RelationFinding(
                            source="维拉·克莱索恩",
                            target="欧文",
                            label="受雇",
                            kind="professional",
                            status="confirmed",
                            first_chapter=1,
                            citations=[c1],
                        )
                    ],
                    evidence=[
                        EvidenceFinding(
                            evidence_id=ev_id1,
                            title="第 1 章原文依据",
                            summary=c1.excerpt,
                            source_type="citation",
                            status="confirmed",
                            citation=c1,
                        )
                    ],
                ),
                ChapterAnalysis(
                    chapter_number=3,
                    chapter_title="第三章",
                    summary="真相线索",
                    evidence=[
                        EvidenceFinding(
                            evidence_id=ev_id2,
                            title="旧信件矛盾",
                            summary="信件显示她与欧文早有联系",
                            source_type="text",
                            status="inferred",
                            citation=c2,
                        )
                    ],
                ),
            ],
            synthesis=BookSynthesis(overview="概览", mysteries=["孤岛邀请之谜"]),
            reconciliation=ReconciliationResult(
                final_claims=[
                    ClaimFinding(
                        statement="维拉与欧文早有往来",
                        kind="analysis_inference",
                        status="confirmed",
                        introduced_chapter=3,
                        citations=[c2],
                    )
                ]
            ),
            evidence_index=[
                EvidenceFinding(
                    evidence_id=ev_id1,
                    title="第 1 章原文依据",
                    summary=c1.excerpt,
                    source_type="citation",
                    status="confirmed",
                    citation=c1,
                ),
                EvidenceFinding(
                    evidence_id=ev_id2,
                    title="旧信件矛盾",
                    summary="信件显示她与欧文早有联系",
                    source_type="text",
                    status="inferred",
                    citation=c2,
                ),
            ],
            audit=EvidenceAudit(),
        )
        repo = SQLAlchemyAnalysisRepository(engine=engine)
        repo.persist_report("j-1", legacy_report)
        s.expire_all()

        # Before historical refresh: raw citation copy is already filtered out from clue board & count!
        assert count_work_clues("w-1", s) == 1
        legacy_wb = workbench_analysis(work, 3, s, user=owner)
        assert [item.title for item in legacy_wb.evidence] == ["旧信件矛盾"]
        # Underlying relation & claim foreign keys to raw citations remain intact!
        rel = s.scalar(select(PersonRelation).where(PersonRelation.work_id == "w-1"))
        assert rel is not None and rel.evidence_id is not None
        assert len(list(s.scalars(select(ClaimEvidence.evidence_id)))) == 1

        # Now run low-cost historical clue reprocessing reusing the completed report
        adapter = StaticModelAdapter(
            {
                "clue_extraction": ClueExtractionResult(
                    clues=[
                        ClueCandidateDecision(
                            title="维拉的职业背景与心理状态",
                            summary="维拉此前在学校任职，长期处于疲惫状态。",
                            reasoning_value="可用于后续核对她接受新工作的原因及相关陈述。",
                            category="character_background",
                            status="uncertain",
                            lifecycle_stage="resolved",
                            first_chapter=1,
                            resolved_chapter=3,
                            related_people=["维拉·克莱索恩"],
                            related_cases=["孤岛邀请之谜"],
                            related_claims=["维拉与欧文早有往来"],
                            lifecycle_history=[
                                ClueLifecycleStep(stage="discovered", chapter=1, note="开篇提及"),
                                ClueLifecycleStep(stage="suspected", chapter=2, note="陈述存疑"),
                                ClueLifecycleStep(stage="resolved", chapter=3, note="旧信印证"),
                            ],
                            evidence_ids=[ev_id1, ev_id2],
                        )
                    ]
                )
            }
        )
        refreshed = run_clue_refresh_job("j-1", adapter=adapter, repository=repo)
        assert refreshed["clues"] == 1
        assert refreshed["persistence"]["inserted_clues"] == 1
        assert refreshed["persistence"]["preserved_citations"] == 2
        s.expire_all()

        # Relation and claim_evidence foreign keys are STILL completely intact!
        rel_after = s.scalar(select(PersonRelation).where(PersonRelation.work_id == "w-1"))
        assert rel_after is not None and rel_after.evidence_id == rel.evidence_id
        assert len(list(s.scalars(select(ClaimEvidence.evidence_id)))) == 1
        # Total rows in evidence table = 2 preserved citations + 1 distilled clue
        assert len(list(s.scalars(select(Evidence).where(Evidence.work_id == "w-1")))) == 3
        # Clue count = 1 distilled clue only
        assert count_work_clues("w-1", s) == 1

        # Spoiler-safe chapter 1 workbench view
        wb_ch1 = workbench_analysis(work, 1, s, user=owner)
        assert len(wb_ch1.evidence) == 1
        item1 = wb_ch1.evidence[0]
        assert item1.title == "维拉的职业背景与心理状态"
        assert item1.clue_category == "character_background"
        assert item1.reasoning_value == "可用于后续核对她接受新工作的原因及相关陈述。"
        assert item1.lifecycle_stage == "discovered"
        assert item1.status == "uncertain"
        assert item1.resolved_chapter is None
        assert item1.excerpt == c1.excerpt
        assert len(item1.lifecycle_history) == 1

        # Full book workbench view reveals full lifecycle
        wb_ch3 = workbench_analysis(work, 3, s, user=owner)
        item3 = wb_ch3.evidence[0]
        assert item3.lifecycle_stage == "resolved"
        assert item3.status == "confirmed"
        assert item3.resolved_chapter == 3
        assert len(item3.lifecycle_history) == 3

        # Knowledge graph was rebuilt with clue nodes & links
        kg = graph_data(work, 3, s)
        assert any(n.category == "clue" and n.name == "维拉的职业背景与心理状态" for n in kg.nodes)
        assert any(e.kind == "supports" for e in kg.edges)

        # API permissions for refresh_completed_clues
        with pytest.raises(HTTPException) as forbidden:
            refresh_completed_clues("j-1", BackgroundTasks(), outsider, s)
        assert forbidden.value.status_code == 403

        accepted = refresh_completed_clues("j-1", BackgroundTasks(), owner, s)
        assert accepted.job_id == "j-1"
        assert accepted.work_id == "w-1"
