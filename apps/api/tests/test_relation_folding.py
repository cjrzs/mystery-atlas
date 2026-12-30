from types import SimpleNamespace

import pytest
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
from mystery_atlas_analyzer.repository import SQLAlchemyAnalysisRepository
from pydantic import ValidationError
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from mystery_atlas_api import knowledge
from mystery_atlas_api.analysis_views import graph_for_work, workbench_analysis
from mystery_atlas_api.database import Base
from mystery_atlas_api.models import (
    AnalysisJob,
    ChapterSnapshot,
    Edition,
    Person,
    PersonRelation,
    Work,
)
from mystery_atlas_api.schemas import GraphSnapshot


def edge(key, label, chapter, *, reverse=False):
    return {
        "id": key,
        "source": "b" if reverse else "a",
        "target": "a" if reverse else "b",
        "label": label,
        "kind": "unknown",
        "status": "confirmed",
        "first_chapter": chapter,
        "evidence": f"原文{chapter}",
    }


def node(key, name):
    return {
        "id": key,
        "name": name,
        "role": "",
        "description": "",
        "group": "confirmed",
        "first_chapter": 1,
    }


def test_old_snapshots_are_folded_without_rewriting_stored_data():
    raw = {
        "identity_version": 1,
        "nodes": [node("a", "甲"), node("b", "乙")],
        "edges": [
            edge("1", "朋友兼同事", 1),
            edge("2", "朋友", 2, reverse=True),
            edge("3", "同僚", 3),
            edge("4", "被询问", 4),
            edge("5", "询问", 5, reverse=True),
        ],
    }
    snap = ChapterSnapshot(chapter=5, graph_payload=raw)
    graph = graph_for_work(Work(slug="test"), 5, None, snapshot=snap)
    assert [e.label for e in graph.edges] == ["朋友", "同事", "被询问"]
    assert [len(e.records) for e in graph.edges] == [2, 2, 2]
    assert len({e.id for e in graph.edges}) == 3
    assert graph.edges[0].id == "1"
    assert graph.edges[2].records[1].reversed
    assert raw["edges"][0]["label"] == "朋友兼同事"
    assert len(raw["edges"]) == 5
    assert GraphSnapshot.model_validate(graph.model_dump()) == graph
    malformed = graph.model_dump()
    malformed["edges"][0]["records"][-1]["chapter"] = 6
    with pytest.raises(ValidationError):
        GraphSnapshot.model_validate(malformed)


def test_cached_knowledge_graph_only_merges_person_edges(monkeypatch):
    stored = {
        "work_slug": "test",
        "through_chapter": 2,
        "nodes": [node("a", "甲"), node("b", "乙"), {**node("c", "信件"), "category": "evidence"}],
        "edges": [
            edge("1", "夫妇", 1),
            edge("2", "妻子", 2, reverse=True),
            {**edge("3", "夫妇", 1), "target": "c"},
            {**edge("4", "妻子", 2), "target": "c"},
        ],
    }
    raw = {"work_id": "w", "edition_id": "e", "knowledge_graph": stored}
    job = SimpleNamespace(edition_id="e", result_summary=raw)
    monkeypatch.setattr(knowledge, "completed_job", lambda *_: job)
    graph = knowledge.graph_data(Work(id="w", slug="test"), 2, None)
    assert [(e.id, e.label) for e in graph.edges] == [("1", "夫妻"), ("3", "夫妇"), ("4", "妻子")]
    assert len(stored["edges"]) == 4


def test_new_report_and_legacy_tables_keep_distinct_ties(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path}/relations.db")
    Base.metadata.create_all(engine)
    repo = SQLAlchemyAnalysisRepository(engine=engine)
    with Session(engine, expire_on_commit=False) as db:
        work = Work(id="w", slug="book", title="书", author="作者")
        edition = Edition(id="e", work_id="w", title="版本", source_format="txt")
        job = AnalysisJob(
            id="j", work_id="w", edition_id="e", stage="persistence", status="running", track="full"
        )
        db.add_all([work, edition, job])
        db.commit()
        chapters = []
        for n, label in enumerate(["丈夫", "妻子", "同事"], 1):
            q = SourceCitation(chapter=n, excerpt=f"原文{n}", verified=True)
            a, b = ("林青", "程云") if n != 2 else ("程云", "林青")
            chapters.append(
                ChapterAnalysis(
                    chapter_number=n,
                    chapter_title=str(n),
                    summary="摘要",
                    people=[PersonFinding(name=x, first_chapter=1, citations=[q]) for x in (a, b)],
                    relations=[
                        RelationFinding(
                            source=a,
                            target=b,
                            label=label,
                            first_chapter=n,
                            status="confirmed",
                            citations=[q],
                        )
                    ],
                )
            )
        report = BookAnalysis(
            work_id="w",
            edition_id="e",
            title="书",
            author="作者",
            chapters=chapters,
            synthesis=BookSynthesis(overview="概览"),
            reconciliation=ReconciliationResult(),
            audit=EvidenceAudit(),
        )
        repo.persist_report("j", report)
        db.expire_all()
        rows = list(db.scalars(select(PersonRelation)))
        assert {r.label for r in rows} == {"夫妻", "同事"}
        assert len(list(db.scalars(select(Person)))) == 2
        for n in [3, 2, 1]:
            wb = workbench_analysis(work, n, db)
            kg = knowledge.graph_data(work, n, db)
            assert wb.graph == graph_for_work(work, n, db)
            assert len(wb.graph.edges) == (2 if n == 3 else 1)
            spouse = next(e for e in wb.graph.edges if e.label == "夫妻")
            assert spouse.first_chapter == 1
            assert [r.chapter for r in spouse.records] == list(range(1, min(n, 2) + 1))
            assert next(e for e in kg.edges if e.label == "夫妻").records == spouse.records
            if n == 1:
                assert (
                    "原文2" not in wb.graph.model_dump_json() and "妻子" not in kg.model_dump_json()
                )
        assert [ch["relations"][0]["label"] for ch in job.result_summary["chapters"]] == [
            "丈夫",
            "妻子",
            "同事",
        ]
        # Force the legacy path by supplying a pre-identity snapshot.
        row = next(r for r in rows if r.label == "夫妻")
        db.add(
            PersonRelation(
                id="extra",
                work_id="w",
                source_person_id=row.target_person_id,
                target_person_id=row.source_person_id,
                label="配偶",
                kind="family",
                status="confirmed",
                first_chapter=2,
            )
        )
        db.commit()
        old = graph_for_work(work, 3, db, snapshot=ChapterSnapshot(chapter=3, graph_payload={}))
        assert {e.label for e in old.edges} == {"夫妻", "同事"}
        assert len(old.edges) == 2
