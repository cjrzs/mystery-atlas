from mystery_atlas_analyzer.clues import (
    citation_id_for,
    extract_clues,
    is_raw_citation_evidence,
    project_clue_for_chapter,
)
from mystery_atlas_analyzer.contracts import (
    AnalysisCheckpoint,
    BookAnalysis,
    BookSynthesis,
    CaseFact,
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
    SourceCitation,
    TimelineEvent,
)
from mystery_atlas_analyzer.deepseek import options
from mystery_atlas_analyzer.knowledge import knowledge_graph
from mystery_atlas_analyzer.model_adapters import StaticModelAdapter


def _sample_citations():
    c1 = SourceCitation(
        chapter=1,
        excerpt="维拉·克莱索恩上学期在学校里忙得精疲力尽。",
        start_char=0,
        end_char=21,
        verified=True,
    )
    c2 = SourceCitation(
        chapter=3,
        excerpt="她坚称自己从未听过欧文先生的名字，但行李中藏着旧信件。",
        start_char=10,
        end_char=36,
        verified=True,
    )
    return c1, c2


def test_raw_citation_detector_catches_verbatim_and_generic_titles():
    excerpt = "维拉·克莱索恩上学期在学校里忙得精疲力尽。"
    assert is_raw_citation_evidence(
        title="第 2 章原文依据",
        summary=excerpt,
        source_type="citation",
        excerpt=excerpt,
    )
    assert is_raw_citation_evidence(
        title="Source support in chapter 2",
        summary="Some summary",
        source_type="text",
        excerpt=excerpt,
    )
    assert is_raw_citation_evidence(
        title="普通标题",
        summary=f"“{excerpt}”",
        source_type="text",
        excerpt=excerpt,
    )
    assert not is_raw_citation_evidence(
        title="维拉的职业背景与心理状态",
        summary="维拉此前在学校任职，长期处于疲惫状态。",
        source_type="character_background",
        excerpt=excerpt,
        lifecycle={"role": "clue"},
    )


def test_extract_clues_filters_verbatim_and_hallucinations_and_tracks_lifecycle():
    c1, c2 = _sample_citations()
    id1, id2 = citation_id_for(c1), citation_id_for(c2)

    chapters = [
        ChapterAnalysis(
            chapter_number=1,
            chapter_title="开端",
            summary="维拉踏上旅程",
            people=[PersonFinding(name="维拉·克莱索恩", first_chapter=1, citations=[c1])],
            evidence=[
                EvidenceFinding(
                    evidence_id=id1,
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
            chapter_title="旧信",
            summary="发现旧信件",
            events=[TimelineEvent(chapter=3, sequence=1, summary="搜查行李发现旧信件", citations=[c2])],
        ),
    ]

    adapter = StaticModelAdapter(
        {
            "clue_extraction": ClueExtractionResult(
                clues=[
                    # Should be rejected: verbatim copy of excerpt
                    ClueCandidateDecision(
                        title="复制原文的无效条目",
                        summary=c1.excerpt,
                        reasoning_value="无效",
                        category="key_clue",
                        first_chapter=1,
                        evidence_ids=[id1],
                    ),
                    # Should be rejected: generic citation title
                    ClueCandidateDecision(
                        title="第 1 章原文依据",
                        summary="这是一条概括",
                        reasoning_value="无效",
                        category="key_clue",
                        first_chapter=1,
                        evidence_ids=[id1],
                    ),
                    # Should be rejected: hallucinated evidence_id
                    ClueCandidateDecision(
                        title="无依据的臆测",
                        summary="完全虚构的线索",
                        reasoning_value="无效",
                        category="key_clue",
                        first_chapter=1,
                        evidence_ids=["ev-nonexistent"],
                    ),
                    # Valid clue with alias category and multi-chapter lifecycle
                    ClueCandidateDecision(
                        title="维拉的职业背景与心理状态",
                        summary="维拉此前在学校任职，长期处于疲惫状态。",
                        reasoning_value="可用于后续核对她接受新工作的原因及相关陈述。",
                        category="人物背景",  # type: ignore[arg-type]
                        status="confirmed",  # should be downgraded at early horizon
                        lifecycle_stage="已回收",  # type: ignore[arg-type]
                        first_chapter=1,
                        resolved_chapter=3,
                        related_people=["维拉·克莱索恩"],
                        related_events=["搜查行李发现旧信件"],
                        related_cases=["谁邀请了所有人上岛"],
                        related_claims=["维拉隐瞒了受雇背景"],
                        lifecycle_history=[
                            ClueLifecycleStep(stage="discovered", chapter=1, note="火车上提及校内疲惫经历"),
                            ClueLifecycleStep(stage="suspected", chapter=2, note="众对其受雇说法产生疑问"),
                            ClueLifecycleStep(stage="resolved", chapter=3, note="旧信件揭示真实背景"),
                        ],
                        evidence_ids=[id1, id2],
                    ),
                ]
            )
        }
    )

    cp = AnalysisCheckpoint()

    def save(**kw):
        for k, v in kw.items():
            setattr(cp, k, v)

    clues = extract_clues(
        chapters=chapters,
        synthesis=BookSynthesis(overview="概览", mysteries=["谁邀请了所有人上岛"]),
        reconciliation=ReconciliationResult(
            final_claims=[
                ClaimFinding(
                    statement="维拉隐瞒了受雇背景",
                    kind="analysis_inference",
                    status="confirmed",
                    introduced_chapter=3,
                    citations=[c2],
                )
            ]
        ),
        investigation=[],
        evidence_index=[],
        adapter=adapter,
        model="deepseek-flash",
        checkpoint=cp,
        save=save,
    )

    assert len(clues) == 1
    clue = clues[0]
    assert clue.clue_id.startswith("clue-")
    assert clue.category == "character_background"
    assert clue.lifecycle_stage == "resolved"
    assert clue.status == "confirmed"
    assert clue.resolved_chapter == 3
    assert len(clue.citations) == 2

    # Spoiler-safe projection at chapter 1 must hide chapters 2-3 progression & never falsely confirm
    ch1 = project_clue_for_chapter(clue, 1, visible_people={"维拉·克莱索恩"}, full_book=False)
    assert ch1 is not None
    assert ch1["lifecycle_stage"] == "discovered"
    assert ch1["status"] == "uncertain"
    assert ch1["resolved_chapter"] is None
    assert len(ch1["lifecycle_history"]) == 1
    assert len(ch1["citations"]) == 1
    assert ch1["citations"][0]["chapter"] == 1

    # At chapter 2, lifecycle progresses to suspected -> inferred
    ch2 = project_clue_for_chapter(clue, 2, visible_people={"维拉·克莱索恩"}, full_book=False)
    assert ch2 is not None
    assert ch2["lifecycle_stage"] == "suspected"
    assert ch2["status"] == "inferred"
    assert ch2["resolved_chapter"] is None

    # At chapter 3 (full book), resolved stage and final chapter are visible
    ch3 = project_clue_for_chapter(clue, 3, visible_people={"维拉·克莱索恩"}, full_book=True)
    assert ch3 is not None
    assert ch3["lifecycle_stage"] == "resolved"
    assert ch3["status"] == "confirmed"
    assert ch3["resolved_chapter"] == 3

    # Re-running with checkpoint reuses cached clues with zero extra model calls
    cached = extract_clues(
        chapters=chapters,
        synthesis=BookSynthesis(overview="概览"),
        reconciliation=ReconciliationResult(),
        investigation=[],
        evidence_index=[],
        adapter=adapter,
        model="deepseek-flash",
        checkpoint=cp,
        save=save,
    )
    assert len(cached) == 1
    assert adapter.calls == ["clue_extraction"]


def test_knowledge_graph_links_clues_to_people_events_cases_claims_without_spoilers():
    c1, c2 = _sample_citations()
    clue = ClueFinding(
        clue_id="clue-vera-bg",
        title="维拉的职业背景与心理状态",
        summary="维拉此前在学校任职，长期处于疲惫状态。",
        reasoning_value="可用于核对她接受新工作的原因。",
        category="character_background",
        status="confirmed",
        lifecycle_stage="resolved",
        first_chapter=1,
        resolved_chapter=3,
        related_people=["维拉·克莱索恩", "未来人物"],
        related_events=["搜查行李发现旧信件"],
        related_cases=["孤岛邀约之谜"],
        related_claims=["维拉隐瞒了受雇背景"],
        lifecycle_history=[
            ClueLifecycleStep(stage="discovered", chapter=1, note="开篇提及"),
            ClueLifecycleStep(stage="resolved", chapter=3, note="旧信印证"),
        ],
        citations=[c1, c2],
    )
    report = BookAnalysis(
        schema_version="2.1",
        work_id="w1",
        edition_id="e1",
        title="孤岛测试",
        author="测试",
        chapters=[
            ChapterAnalysis(
                chapter_number=1,
                chapter_title="第一章",
                summary="开端",
                people=[PersonFinding(name="维拉·克莱索恩", first_chapter=1, citations=[c1])],
            ),
            ChapterAnalysis(
                chapter_number=3,
                chapter_title="第三章",
                summary="揭露",
                people=[PersonFinding(name="未来人物", first_chapter=3, citations=[c2])],
                events=[TimelineEvent(chapter=3, sequence=1, summary="搜查行李发现旧信件", citations=[c2])],
            ),
        ],
        investigation=[
            CaseFact(kind="case", title="孤岛邀约之谜", detail="核心案件", citations=[c1]),
            CaseFact(
                kind="deduction",
                title="维拉隐瞒了受雇背景",
                detail="旧信件说明她早知内情",
                people=["维拉·克莱索恩"],
                citations=[c2],
            ),
        ],
        clues=[clue],
        synthesis=BookSynthesis(overview="概览", mysteries=["孤岛邀约之谜"]),
        reconciliation=ReconciliationResult(
            final_claims=[
                ClaimFinding(
                    statement="维拉隐瞒了受雇背景",
                    kind="analysis_inference",
                    status="confirmed",
                    introduced_chapter=3,
                    citations=[c2],
                )
            ]
        ),
        audit=EvidenceAudit(),
    )

    early = knowledge_graph("island", 1, report)
    clue_nodes_early = [n for n in early.nodes if n.category == "clue"]
    assert len(clue_nodes_early) == 1
    assert clue_nodes_early[0].lifecycle_stage == "discovered"
    assert clue_nodes_early[0].status == "uncertain"
    assert clue_nodes_early[0].resolved_chapter is None
    assert "未来人物" not in early.model_dump_json()
    assert any(e.kind == "involves" for e in early.edges)
    assert any(e.kind == "citation" for e in early.edges)

    full = knowledge_graph("island", 3, report)
    clue_nodes_full = [n for n in full.nodes if n.category == "clue"]
    assert len(clue_nodes_full) == 1
    assert clue_nodes_full[0].lifecycle_stage == "resolved"
    assert clue_nodes_full[0].status == "confirmed"
    edge_kinds = {e.kind for e in full.edges}
    assert {"citation", "involves", "related_event", "case_link", "supports"}.issubset(edge_kinds)


def test_clue_extraction_uses_low_thinking_on_deepseek():
    opts = options("deepseek-flash", "clue_extraction", 0.1)
    assert opts["thinking"]["type"] == "enabled"
    assert opts["reasoning_effort"] == "low"
