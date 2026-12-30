from __future__ import annotations

from mystery_atlas_analyzer.clues import (
    is_clue_lifecycle,
    is_raw_citation_evidence,
    project_clue_for_chapter,
)
from mystery_atlas_analyzer.identities import key as name_key
from sqlalchemy import Integer, column, func, select, true
from sqlalchemy.orm import Session, defer

from .analysis_retry import (
    analysis_retry_hint,
    can_manage_analysis,
    can_restart_from_beginning,
    can_retry_from_checkpoint,
    identity_refresh_status,
)
from .knowledge import completed_job
from .models import (
    AnalysisJob,
    ChapterSnapshot,
    Edition,
    Evidence,
    Person,
    PersonRelation,
    User,
    Work,
)
from .schemas import (
    GraphEdge,
    GraphNode,
    GraphSnapshot,
    WorkbenchAnalysisResponse,
    WorkbenchChapterSnapshot,
    WorkbenchClueLifecycleStep,
    WorkbenchEvidence,
    WorkbenchTimelineEvent,
)


def select_work_clues(evidence_rows: list[Evidence]) -> list[Evidence]:
    """Separate distilled investigative clues from low-level supporting citation anchors."""
    distilled = [item for item in evidence_rows if is_clue_lifecycle(item.lifecycle)]
    if distilled:
        return distilled
    return [
        item
        for item in evidence_rows
        if not is_raw_citation_evidence(
            title=item.title,
            summary=item.summary,
            source_type=item.source_type,
            excerpt=str(item.citation.get("excerpt", ""))
            if isinstance(item.citation, dict)
            else "",
            lifecycle=item.lifecycle,
        )
    ]


def count_work_clues(work_id: str, session: Session) -> int:
    rows = list(session.scalars(select(Evidence).where(Evidence.work_id == work_id)))
    return len(select_work_clues(rows))


def graph_for_work(
    work: Work,
    through_chapter: int,
    session: Session,
    *,
    snapshot: ChapterSnapshot | None = None,
) -> GraphSnapshot:
    """Read chapter-local identities. Legacy reports still use the original person tables."""
    snapshot = snapshot or session.scalar(
        select(ChapterSnapshot)
        .where(ChapterSnapshot.work_id == work.id, ChapterSnapshot.chapter <= through_chapter)
        .order_by(ChapterSnapshot.chapter.desc())
        .limit(1)
    )
    payload = snapshot.graph_payload if snapshot else {}
    if isinstance(payload, dict) and payload.get("identity_version") == 1:
        return GraphSnapshot(
            work_slug=work.slug,
            through_chapter=through_chapter,
            nodes=payload["nodes"],
            edges=payload["edges"],
        )
    if not snapshot and session.scalar(
        select(ChapterSnapshot.id)
        .where(
            ChapterSnapshot.work_id == work.id,
            ChapterSnapshot.chapter > through_chapter,
            ChapterSnapshot.graph_payload["identity_version"].as_integer() == 1,
        )
        .limit(1)
    ):
        return GraphSnapshot(
            work_slug=work.slug, through_chapter=through_chapter, nodes=[], edges=[]
        )
    people = list(
        session.scalars(
            select(Person)
            .where(
                Person.work_id == work.id,
                Person.first_chapter <= through_chapter,
            )
            .order_by(Person.first_chapter, Person.canonical_name)
        )
    )
    person_ids = {person.id for person in people}
    relations = (
        list(
            session.scalars(
                select(PersonRelation)
                .where(
                    PersonRelation.work_id == work.id,
                    PersonRelation.first_chapter <= through_chapter,
                    PersonRelation.source_person_id.in_(person_ids),
                    PersonRelation.target_person_id.in_(person_ids),
                )
                .order_by(PersonRelation.first_chapter, PersonRelation.label)
            )
        )
        if person_ids
        else []
    )
    evidence_ids = {relation.evidence_id for relation in relations if relation.evidence_id}
    evidence_by_id = (
        {
            item.id: item
            for item in session.scalars(
                select(Evidence).where(
                    Evidence.id.in_(evidence_ids),
                    Evidence.work_id == work.id,
                    Evidence.first_chapter <= through_chapter,
                )
            )
        }
        if evidence_ids
        else {}
    )
    return GraphSnapshot(
        work_slug=work.slug,
        through_chapter=through_chapter,
        nodes=[
            GraphNode(
                id=person.id,
                name=person.canonical_name,
                role=person.role,
                group=person.identity_status,
                first_chapter=person.first_chapter,
                description=person.description,
            )
            for person in people
        ],
        edges=[
            GraphEdge(
                id=relation.id,
                source=relation.source_person_id,
                target=relation.target_person_id,
                label=relation.label,
                kind=relation.kind,
                status=(
                    relation.status
                    if relation.status in {"confirmed", "inferred", "disputed"}
                    else "inferred"
                ),
                first_chapter=relation.first_chapter,
                evidence=(
                    str(evidence_by_id[relation.evidence_id].citation.get("excerpt", ""))
                    if relation.evidence_id in evidence_by_id
                    else ""
                ),
            )
            for relation in relations
        ],
    )


def workbench_analysis(
    work: Work,
    through_chapter: int,
    session: Session,
    *,
    user: User | None = None,
) -> WorkbenchAnalysisResponse:
    job = session.scalar(
        select(AnalysisJob)
        .options(defer(AnalysisJob.result_summary))
        .where(AnalysisJob.work_id == work.id)
        .order_by(AnalysisJob.created_at.desc())
        .limit(1)
    )
    # Graph and timeline are cumulative. Earlier snapshots only provide summaries.
    visible = (
        ChapterSnapshot.work_id == work.id,
        ChapterSnapshot.chapter <= through_chapter,
    )
    snapshots = session.execute(
        select(ChapterSnapshot.chapter, ChapterSnapshot.summary)
        .where(*visible)
        .order_by(ChapterSnapshot.chapter)
    ).all()
    latest_snapshot = session.scalar(
        select(ChapterSnapshot).where(*visible).order_by(ChapterSnapshot.chapter.desc()).limit(1)
    )
    timeline_payload = latest_snapshot.timeline_payload if latest_snapshot else []
    timeline = [
        WorkbenchTimelineEvent.model_validate(item)
        for item in timeline_payload
        if isinstance(item, dict)
        and isinstance(item.get("chapter"), int)
        and item["chapter"] <= through_chapter
        and all(
            isinstance(ref, dict)
            and isinstance(ref.get("chapter"), int)
            and ref["chapter"] <= through_chapter
            for ref in item.get("citations") or []
        )
    ]
    # Legacy works without distilled clues still fall back to non-citation evidence.
    distilled = Evidence.lifecycle["role"].as_string() == "clue"
    has_clues = session.scalar(
        select(Evidence.id).where(Evidence.work_id == work.id, distilled).limit(1)
    )
    evidence_query = select(Evidence).where(
        Evidence.work_id == work.id, Evidence.first_chapter <= through_chapter
    )
    if has_clues is not None:
        evidence_query = evidence_query.where(distilled)
    visible_evidence = list(
        session.scalars(evidence_query.order_by(Evidence.first_chapter, Evidence.created_at))
    )
    selected_clues = select_work_clues(visible_evidence)
    graph = graph_for_work(work, through_chapter, session, snapshot=latest_snapshot)
    payload = latest_snapshot.graph_payload if latest_snapshot else {}
    names = (
        payload.get("names")
        if isinstance(payload, dict) and payload.get("identity_version") == 1
        else None
    )
    visible_people = {node.name for node in graph.nodes}
    max_snapshot_chapter = (
        session.scalar(
            select(func.max(ChapterSnapshot.chapter)).where(ChapterSnapshot.work_id == work.id)
        )
        or 0
    )
    edition = session.get(Edition, job.edition_id) if job else None
    permitted = bool(job and edition and can_manage_analysis(user, work, edition))
    completed = (
        job
        if job and job.status == "completed" and job.track == "full"
        else completed_job(session, work.id)
    )
    max_report_chapter = 0
    metrics = {}
    if completed:
        if session.get_bind().dialect.name == "postgresql":
            # Leave the full report and knowledge graph in PostgreSQL.
            report = AnalysisJob.result_summary
            chapters = (
                func.json_to_recordset(report["chapters"])
                .table_valued(column("chapter_number", Integer))
                .render_derived(with_types=True)
            )
            max_report_chapter = (
                session.scalar(
                    select(func.max(chapters.c.chapter_number))
                    .select_from(AnalysisJob)
                    .join(chapters, true())
                    .where(AnalysisJob.id == completed.id)
                )
                or 0
            )
            metrics = (
                session.scalar(select(report["engine"]).where(AnalysisJob.id == completed.id))
                or {}
            )
        else:
            summary = completed.result_summary or {}
            metrics = summary.get("engine") or {}
            max_report_chapter = max(
                (
                    ch["chapter_number"]
                    for ch in summary.get("chapters") or []
                    if isinstance(ch, dict) and isinstance(ch.get("chapter_number"), int)
                ),
                default=0,
            )
    refresh = None
    if job and permitted:
        refresh = session.scalar(
            select(AnalysisJob.result_summary["identity_refresh"]).where(AnalysisJob.id == job.id)
        )
    max_chapter = max(max_snapshot_chapter, max_report_chapter)
    full_book = max_chapter > 0 and through_chapter >= max_chapter

    clue_items: list[WorkbenchEvidence] = []
    for item in selected_clues:
        if not isinstance(item.citation, dict):
            continue
        citation_chapter = item.citation.get("chapter", item.first_chapter)
        if not isinstance(citation_chapter, int) or citation_chapter > through_chapter:
            continue
        if is_clue_lifecycle(item.lifecycle):
            lifecycle = item.lifecycle
            if names is not None:
                lifecycle = {
                    **lifecycle,
                    "related_people": list(
                        dict.fromkeys(
                            names[name_key(name)]
                            for name in lifecycle.get("related_people") or []
                            if isinstance(name, str) and name_key(name) in names
                        )
                    ),
                }
            projected = project_clue_for_chapter(
                {
                    "first_chapter": item.first_chapter,
                    "category": lifecycle.get("category") or item.source_type,
                    "status": item.status,
                    "lifecycle_stage": lifecycle.get("lifecycle_stage") or "discovered",
                    "resolved_chapter": lifecycle.get("resolved_chapter"),
                    "reasoning_value": lifecycle.get("reasoning_value") or "",
                    "related_people": lifecycle.get("related_people") or [],
                    "related_events": lifecycle.get("related_events") or [],
                    "related_cases": lifecycle.get("related_cases") or [],
                    "related_claims": lifecycle.get("related_claims") or [],
                    "lifecycle_history": lifecycle.get("lifecycle_history") or [],
                    "citations": lifecycle.get("citations") or [item.citation],
                },
                through_chapter,
                visible_people=visible_people if visible_people else None,
                full_book=full_book,
            )
            if projected is None:
                continue
            visible_citations = projected["citations"]
            excerpt = (
                str(visible_citations[0].get("excerpt", ""))
                if visible_citations
                else str(item.citation.get("excerpt", ""))
            )
            clue_items.append(
                WorkbenchEvidence(
                    id=item.id,
                    title=item.title,
                    summary=item.summary,
                    source_type=str(projected["category"]),
                    status=str(projected["status"]),
                    first_chapter=item.first_chapter,
                    excerpt=excerpt,
                    clue_category=str(projected["category"]),
                    reasoning_value=str(projected["reasoning_value"]),
                    lifecycle_stage=str(projected["lifecycle_stage"]),
                    resolved_chapter=projected["resolved_chapter"],
                    related_people=list(projected["related_people"]),
                    lifecycle_history=[
                        WorkbenchClueLifecycleStep(
                            stage=str(step["stage"]),
                            chapter=int(step["chapter"]),
                            note=str(step.get("note") or ""),
                        )
                        for step in projected["lifecycle_history"]
                    ],
                )
            )
        else:
            clue_items.append(
                WorkbenchEvidence(
                    id=item.id,
                    title=item.title,
                    summary=item.summary,
                    source_type=item.source_type,
                    status=item.status,
                    first_chapter=item.first_chapter,
                    excerpt=str(item.citation.get("excerpt", "")),
                )
            )

    return WorkbenchAnalysisResponse(
        engine={
            k: metrics[k]
            for k in (
                "version",
                "prompt_version",
                "reading_model",
                "truth_model",
                "elapsed_ms",
                "estimated_cny",
            )
            if k in metrics
        },
        person_aliases=payload.get("aliases", {}) if names is not None else {},
        identity_status=identity_refresh_status(refresh),
        can_refresh_identities=bool(
            permitted
            and job
            and job.status == "completed"
            and job.track == "full"
            and max_report_chapter
        ),
        can_reanalyze=bool(permitted and job and job.status == "completed"),
        work_id=work.id,
        work_slug=work.slug,
        job_id=job.id if job else None,
        through_chapter=through_chapter,
        status=job.status if job else work.status,
        stage=(
            job.stage if job else ("completed" if work.analysis_progress == 100 else "not_started")
        ),
        progress=job.progress if job else work.analysis_progress,
        error=job.error if job else None,
        heartbeat_at=job.heartbeat_at if job else None,
        current_call_id=job.current_call_id if job else None,
        stage_detail=job.stage_detail if job else None,
        response_chars=job.response_chars if job else 0,
        content_idle_seconds=job.content_idle_seconds if job else 0,
        can_manage_retry=permitted,
        can_retry=bool(job and permitted and can_retry_from_checkpoint(job)),
        can_restart=bool(job and permitted and can_restart_from_beginning(job)),
        retry_hint=analysis_retry_hint(
            job,
            user=user,
            permitted=permitted,
        ),
        graph=graph,
        timeline=timeline,
        chapters=[
            WorkbenchChapterSnapshot(chapter=item.chapter, summary=item.summary)
            for item in snapshots
        ],
        evidence=clue_items,
    )
