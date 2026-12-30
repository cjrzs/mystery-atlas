"""Read the knowledge graph independently of the workbench character view."""

from mystery_atlas_analyzer.contracts import BookAnalysis
from mystery_atlas_analyzer.knowledge import KnowledgeGraph, knowledge_graph
from mystery_atlas_analyzer.relations import fold_relations
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import AnalysisJob, Work


def completed_job(session: Session, work_id: str) -> AnalysisJob | None:
    return session.scalar(
        select(AnalysisJob)
        .where(
            AnalysisJob.work_id == work_id,
            AnalysisJob.status == "completed",
            AnalysisJob.track == "full",
        )
        .order_by(AnalysisJob.updated_at.desc())
        .limit(1)
    )


def graph_data(work: Work, through_chapter: int, session: Session) -> KnowledgeGraph:
    job = completed_job(session, work.id)
    if not job or not isinstance(job.result_summary, dict):
        return KnowledgeGraph(
            work_slug=work.slug, through_chapter=through_chapter, nodes=[], edges=[]
        )
    raw = job.result_summary
    if raw.get("work_id") != work.id or raw.get("edition_id") != job.edition_id:
        raise ValueError("analysis report does not match this edition")
    stored = raw.get("knowledge_graph")
    if (
        isinstance(stored, dict)
        and type(stored.get("through_chapter")) is int
        and through_chapter >= stored["through_chapter"]
    ):
        try:
            graph = KnowledgeGraph.model_validate(stored)
            people = {n.id: n.name for n in graph.nodes if n.category == "person"}
            ties, other = [], []
            for edge in graph.edges:
                if edge.source in people and edge.target in people:
                    ties.append(edge)
                else:
                    other.append(edge)
            return graph.model_copy(
                update={
                    "work_slug": work.slug,
                    "through_chapter": through_chapter,
                    "edges": [*fold_relations(ties, through_chapter, people), *other],
                }
            )
        except ValidationError:
            pass
    # For partial reads, rebuild from visible chapters only. Full-book aliases can reveal a later identity.
    report = BookAnalysis.model_validate(
        {k: v for k, v in raw.items() if k in BookAnalysis.model_fields}
    )
    if not report.chapters:
        return KnowledgeGraph(
            work_slug=work.slug, through_chapter=through_chapter, nodes=[], edges=[]
        )
    return knowledge_graph(work.slug, through_chapter, report)
