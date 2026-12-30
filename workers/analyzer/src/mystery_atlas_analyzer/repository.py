from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from sqlalchemy import MetaData, Table, create_engine, delete, insert, or_, select, update
from sqlalchemy.engine import Engine

from . import checkpoint_store
from .points import close_in_transaction
from .clues import is_clue_lifecycle, is_raw_citation_evidence
from .contracts import (
    AnalysisCheckpoint,
    BookAnalysis,
    BookInput,
    BookSynthesis,
    ChapterAnalysis,
    ClaimFinding,
    ClueFinding,
    EvidenceAudit,
    EvidenceFinding,
    PersonFinding,
    ReconciliationResult,
    SourceChapter,
    SourceCitation,
)
from .identities import key as name_key
from .identities import project
from .knowledge import knowledge_graph


@dataclass(frozen=True)
class LoadedJob:
    job_id: str
    track: str
    work_id: str
    edition_id: str
    status: str
    stage: str
    progress: int
    book: BookInput
    checkpoint: AnalysisCheckpoint


def _stable_id(kind: str, *parts: object) -> str:
    value = ":".join(str(part).strip().casefold() for part in parts)
    return str(uuid5(NAMESPACE_URL, f"mystery-atlas:{kind}:{value}"))


def _json_value(value: Any) -> Any:
    if isinstance(value, str):
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return value
    return value


def _normal_text(value: str) -> str:
    return re.sub(r"\s+", "", value).casefold()


class SQLAlchemyAnalysisRepository:
    """Persistence adapter for the analyzer's database seam."""

    REQUIRED_TABLES = {
        "analysis_jobs",
        "book_imports",
        "cases",
        "chapter_snapshots",
        "chapters",
        "claim_evidence",
        "claims",
        "editions",
        "evidence",
        "people",
        "person_aliases",
        "person_relations",
        "works",
    }

    def __init__(
        self,
        database_url: str | None = None,
        *,
        engine: Engine | None = None,
    ) -> None:
        if engine is None and not database_url:
            raise ValueError("database_url or engine is required")
        self.engine = engine or create_engine(str(database_url), pool_pre_ping=True)
        self.metadata = MetaData()
        self.billing_token: str | None = None
        self._previous: dict[str, AnalysisCheckpoint] = {}
        self._summary_metadata: dict[str, dict] = {}
        self.metadata.reflect(bind=self.engine)
        missing = self.REQUIRED_TABLES.difference(self.metadata.tables)
        if missing:
            raise RuntimeError(f"analysis database is missing tables: {sorted(missing)}")

    def table(self, name: str) -> Table:
        return self.metadata.tables[name]

    def load_job(self, job_id: str) -> LoadedJob:
        jobs = self.table("analysis_jobs")
        editions = self.table("editions")
        works = self.table("works")
        imports = self.table("book_imports")
        with self.engine.connect() as connection:
            job = connection.execute(
                select(jobs).where(jobs.c.id == job_id)
            ).mappings().one_or_none()
            if job is None:
                raise LookupError(f"analysis job {job_id} does not exist")
            edition = connection.execute(
                select(editions).where(editions.c.id == job["edition_id"])
            ).mappings().one_or_none()
            work = connection.execute(
                select(works).where(works.c.id == job["work_id"])
            ).mappings().one_or_none()
            book_import = connection.execute(
                select(imports)
                .where(imports.c.edition_id == job["edition_id"])
                .order_by(imports.c.created_at.desc())
            ).mappings().first()

        if edition is None or work is None:
            raise LookupError(f"analysis job {job_id} has no work or edition")
        if book_import is None:
            raise LookupError(f"edition {job['edition_id']} has no imported source")

        chapter_values = _json_value(book_import["chapters"])
        if not isinstance(chapter_values, list) or not chapter_values:
            raise ValueError("imported book has no parsed chapters")
        job_structure_version = str(job.get("structure_version") or "")
        import_structure_version = str(book_import.get("structure_version") or "")
        if (
            job_structure_version
            and import_structure_version
            and job_structure_version != import_structure_version
        ):
            raise ValueError(
                "analysis job is bound to an outdated chapter structure"
            )
        chapters = [
            SourceChapter(
                number=int(item.get("number", index + 1)),
                title=str(item.get("title") or ""),
                text=str(item.get("text") or ""),
                source_locator=dict(item.get("source_locator") or {}),
                structural_path=list(item.get("structural_path") or []),
                content_type=str(item.get("content_type") or "chapter"),
                structure_version=str(item.get("structure_version") or ""),
            )
            for index, item in enumerate(chapter_values)
            if isinstance(item, dict)
        ]
        book = BookInput(
            work_id=str(work["id"]),
            edition_id=str(edition["id"]),
            title=str(work["title"]),
            author=str(work["author"]),
            language=str(edition["language"] or "zh-CN"),
            structure_version=import_structure_version,
            chapters=chapters,
        )
        result_summary = _json_value(job["result_summary"])
        checkpoint_payload = (
            result_summary.get("checkpoint")
            if isinstance(result_summary, dict)
            else None
        )
        if isinstance(result_summary, dict):
            self._summary_metadata[job_id] = {
                k: v for k, v in result_summary.items() if k != "checkpoint"
            }
        if isinstance(checkpoint_payload, dict) and "item_counts" in checkpoint_payload:
            with self.engine.connect() as conn:
                checkpoint = checkpoint_store.read_incremental(
                    conn, self.table(checkpoint_store.TABLE), job_id, checkpoint_payload
                )
            self._previous[job_id] = checkpoint
        else:
            self._previous.pop(job_id, None)
            checkpoint = AnalysisCheckpoint.model_validate(checkpoint_payload or {})
        return LoadedJob(
            job_id=job_id,
            track=str(job["track"]),
            work_id=str(work["id"]),
            edition_id=str(edition["id"]),
            status=str(job["status"]),
            stage=str(job["stage"]),
            progress=int(job["progress"]),
            book=book,
            checkpoint=checkpoint,
        )

    def save_checkpoint(
        self,
        job_id: str,
        checkpoint: AnalysisCheckpoint,
    ) -> None:
        jobs = self.table("analysis_jobs")
        if job_id in self._previous or len(checkpoint.chapters) + len(checkpoint.chapter_work) >= 128:
            with self.engine.begin() as connection:
                checkpoint_store.save_incremental(
                    connection, jobs, self.table(checkpoint_store.TABLE), job_id, checkpoint,
                    self._previous.get(job_id), self._summary_metadata.get(job_id, {}),
                )
            self._previous[job_id] = checkpoint
            return
        with self.engine.begin() as connection:
            current = connection.execute(
                select(jobs.c.result_summary).where(jobs.c.id == job_id)
            ).scalar_one_or_none()
            if current is None:
                raise LookupError(f"analysis job {job_id} does not exist")
            decoded = _json_value(current)
            result_summary = dict(decoded) if isinstance(decoded, dict) else {}
            result_summary["checkpoint"] = checkpoint.model_dump(mode="json")
            connection.execute(
                update(jobs)
                .where(jobs.c.id == job_id)
                .values(result_summary=result_summary)
            )

    def update_job(
        self,
        job_id: str,
        *,
        status: str,
        stage: str,
        progress: int,
        error: str | None = None,
        stage_detail: str | None = None,
    ) -> None:
        jobs = self.table("analysis_jobs")
        works = self.table("works")
        with self.engine.begin() as connection:
            job = connection.execute(
                select(jobs.c.work_id).where(jobs.c.id == job_id)
            ).mappings().one_or_none()
            if job is None:
                raise LookupError(f"analysis job {job_id} does not exist")
            values: dict[str, Any] = {
                "status": status,
                "stage": stage,
                "progress": progress,
                "error": error,
            }
            if stage_detail is not None and "stage_detail" in jobs.c:
                values["stage_detail"] = stage_detail[:300]
            connection.execute(
                update(jobs)
                .where(jobs.c.id == job_id)
                .values(**values)
            )
            connection.execute(
                update(works)
                .where(works.c.id == job["work_id"])
                .values(
                    analysis_progress=progress,
                    status="analyzing" if status == "running" else status,
                )
            )

    def heartbeat_job(
        self,
        job_id: str,
        *,
        call_id: str,
        task: str,
        response_chars: int,
        content_idle_seconds: int,
    ) -> None:
        jobs = self.table("analysis_jobs")
        now = datetime.now(UTC)
        values: dict[str, Any] = {
            "heartbeat_at": now,
            "current_call_id": call_id,
            "stage_detail": task[:300],
            "response_chars": response_chars,
            "content_idle_seconds": content_idle_seconds,
        }
        if "updated_at" in jobs.c:
            values["updated_at"] = now
        values = {name: value for name, value in values.items() if name in jobs.c}
        with self.engine.begin() as connection:
            if values:
                result = connection.execute(
                    update(jobs)
                    .where(jobs.c.id == job_id)
                    .values(**values)
                )
                exists = result.rowcount == 1
            else:
                exists = (
                    connection.execute(
                        select(jobs.c.id).where(jobs.c.id == job_id)
                    ).scalar_one_or_none()
                    is not None
                )
            if not exists:
                raise LookupError(f"analysis job {job_id} does not exist")

    def _row_exists(self, connection: Any, table: Table, row_id: str) -> bool:
        return (
            connection.execute(
                select(table.c.id).where(table.c.id == row_id)
            ).scalar_one_or_none()
            is not None
        )

    def _insert_once(
        self,
        connection: Any,
        table: Table,
        values: dict[str, Any],
    ) -> bool:
        insert_values = dict(values)
        now = datetime.now(UTC)
        if "created_at" in table.c and "created_at" not in insert_values:
            insert_values["created_at"] = now
        if "updated_at" in table.c and "updated_at" not in insert_values:
            insert_values["updated_at"] = now
        row_id = str(insert_values["id"])
        if self._row_exists(connection, table, row_id):
            return False
        connection.execute(insert(table).values(**insert_values))
        return True

    def _clear_existing_analysis(
        self,
        connection: Any,
        *,
        work_id: str,
    ) -> int:
        snapshots = self.table("chapter_snapshots")
        cases = self.table("cases")
        people = self.table("people")
        aliases = self.table("person_aliases")
        relations = self.table("person_relations")
        evidence = self.table("evidence")
        claims = self.table("claims")
        claim_evidence = self.table("claim_evidence")

        person_ids = select(people.c.id).where(people.c.work_id == work_id)
        evidence_ids = select(evidence.c.id).where(evidence.c.work_id == work_id)
        claim_ids = select(claims.c.id).where(claims.c.work_id == work_id)
        removed = 0
        statements = [
            delete(claim_evidence).where(
                or_(
                    claim_evidence.c.claim_id.in_(claim_ids),
                    claim_evidence.c.evidence_id.in_(evidence_ids),
                )
            ),
            delete(relations).where(relations.c.work_id == work_id),
            delete(aliases).where(aliases.c.person_id.in_(person_ids)),
            delete(claims).where(claims.c.work_id == work_id),
            delete(evidence).where(evidence.c.work_id == work_id),
            delete(snapshots).where(snapshots.c.work_id == work_id),
            delete(cases).where(cases.c.work_id == work_id),
            delete(people).where(people.c.work_id == work_id),
        ]
        for statement in statements:
            result = connection.execute(statement)
            removed += max(result.rowcount or 0, 0)
        return removed

    @staticmethod
    def _aggregate_claims(report: BookAnalysis) -> dict[str, ClaimFinding]:
        def key(statement: str) -> str:
            return " ".join(statement.casefold().split())

        review = report.reconciliation
        blocked = {key(text) for text in review.unsupported_claims}
        reviewed = {key(c.statement) for c in [*report.synthesis.claims, *review.final_claims]}
        result: dict[str, ClaimFinding] = {}
        for chapter in report.chapters:
            for claim in chapter.claims:
                name = key(claim.statement)
                if name in blocked or name in reviewed or not name:
                    continue
                if name not in result or result[name].confidence < claim.confidence:
                    result[name] = claim.model_copy(update={"status":"uncertain"})
        for claim in review.final_claims:
            name = key(claim.statement)
            if name and name not in blocked:
                if not any(c.verified for c in claim.citations):
                    claim = claim.model_copy(update={"status": "uncertain"})
                if name not in result or result[name].status != "uncertain":
                    result[name] = claim
        return result

    def _write_cast(
        self,
        connection: Any,
        report: BookAnalysis,
        evidence_by_excerpt: dict[tuple[int, str], str],
        counts: dict[str, int],
    ) -> None:
        people = self.table("people")
        aliases = self.table("person_aliases")
        relations = self.table("person_relations")
        cast = project(
            report.chapters, max(c.chapter_number for c in report.chapters), report.identity_links
        )
        alias_evidence = {}
        for link in report.identity_links:
            for q in sorted(link.evidence, key=lambda c: c.chapter, reverse=True):
                eid = evidence_by_excerpt.get((q.chapter, _normal_text(q.excerpt)))
                if eid:
                    for alias in (link.left, link.right):
                        alias_evidence.setdefault(name_key(alias), eid)
                    break
        for chapter in report.chapters:
            for p in chapter.people:
                for alias in p.aliases:
                    for q in p.citations:
                        eid = evidence_by_excerpt.get((q.chapter, _normal_text(q.excerpt)))
                        if q.verified and eid and name_key(alias) in name_key(q.excerpt):
                            alias_evidence.setdefault(name_key(alias), eid)
                            break
        person_ids: dict[str, str] = {}
        for person in cast.people.values():
            person_id = _stable_id(
                "person",
                report.work_id,
                person.name,
            )
            person_ids[person.name.strip().casefold()] = person_id
            inserted = self._insert_once(
                connection,
                people,
                {
                    "id": person_id,
                    "work_id": report.work_id,
                    "canonical_name": person.name[:200],
                    "role": person.role[:200],
                    "description": person.description,
                    "first_chapter": person.first_chapter,
                    "identity_status": "confirmed"
                    if any(item.verified for item in person.citations)
                    else "inferred",
                },
            )
            counts["people" if inserted else "preserved_existing"] += 1
            for alias in person.aliases:
                alias_id = _stable_id("person-alias", person_id, alias)
                alias_inserted = self._insert_once(
                    connection,
                    aliases,
                    {
                        "id": alias_id,
                        "person_id": person_id,
                        "name": alias[:200],
                        "first_chapter": cast.first[name_key(alias)],
                        "merge_reveal_chapter": cast.reveal[name_key(alias)],
                        "evidence_id": alias_evidence.get(name_key(alias)),
                    },
                )
                counts["aliases" if alias_inserted else "preserved_existing"] += 1

        for relation in cast.relations:
            source_id = person_ids.get(relation.source.strip().casefold())
            target_id = person_ids.get(relation.target.strip().casefold())
            if not source_id or not target_id or source_id == target_id:
                continue
            relation_id = _stable_id(
                "relation",
                report.work_id,
                relation.source,
                relation.target,
                relation.kind,
                relation.label,
            )
            relation_evidence_id = next(
                (
                    evidence_id
                    for citation in relation.citations
                    if citation.verified
                    for evidence_id in [
                        evidence_by_excerpt.get((citation.chapter, _normal_text(citation.excerpt)))
                    ]
                    if evidence_id
                ),
                None,
            )
            inserted = self._insert_once(
                connection,
                relations,
                {
                    "id": relation_id,
                    "work_id": report.work_id,
                    "source_person_id": source_id,
                    "target_person_id": target_id,
                    "label": relation.label[:120],
                    "kind": relation.kind[:40],
                    "status": relation.status,
                    "first_chapter": relation.first_chapter,
                    "resolved_chapter": None,
                    "evidence_id": relation_evidence_id,
                },
            )
            counts["relations" if inserted else "preserved_existing"] += 1

    @staticmethod
    def _snapshot_cast(report: BookAnalysis, chapter: int) -> dict[str, Any]:
        cast = project(report.chapters, chapter, report.identity_links)

        def pid(name):
            return _stable_id("person", report.work_id, name)

        return {
            "identity_version": 1,
            "nodes": [
                {
                    "id": pid(p.name),
                    "name": p.name,
                    "role": p.role,
                    "description": p.description,
                    "first_chapter": p.first_chapter,
                    "group": "confirmed" if p.citations else "inferred",
                }
                for p in sorted(cast.people.values(), key=lambda p: (p.first_chapter, p.name))
            ],
            "names": cast.names,
            "aliases": {pid(p.name): p.aliases for p in cast.people.values() if p.aliases},
            "edges": [
                {
                    "id": _stable_id(
                        "relation", report.work_id, r.source, r.target, r.kind, r.label
                    ),
                    "source": pid(r.source),
                    "target": pid(r.target),
                    "kind": r.kind,
                    "label": r.label,
                    "first_chapter": r.first_chapter,
                    "status": r.status if r.status != "uncertain" else "inferred",
                    "evidence": next((q.excerpt for q in r.citations if q.verified), ""),
                    "records": [note.model_dump(mode="json") for note in r.records],
                }
                for r in cast.relations
            ],
        }

    def persist_report(self, job_id: str, report: BookAnalysis) -> dict[str, int]:
        jobs = self.table("analysis_jobs")
        works = self.table("works")
        chapters_table = self.table("chapters")
        snapshots = self.table("chapter_snapshots")
        cases = self.table("cases")
        evidence_table = self.table("evidence")
        claims_table = self.table("claims")
        claim_evidence = self.table("claim_evidence")

        counts = {
            "chapter_snapshots": 0,
            "cases": 0,
            "people": 0,
            "aliases": 0,
            "relations": 0,
            "evidence": 0,
            "clues": 0,
            "claims": 0,
            "claim_links": 0,
            "preserved_existing": 0,
            "removed_existing": 0,
        }
        with self.engine.begin() as connection:
            job = connection.execute(
                select(jobs.c.work_id, jobs.c.edition_id, jobs.c.track).where(jobs.c.id == job_id)
            ).mappings().one_or_none()
            if job is None:
                raise LookupError(f"analysis job {job_id} does not exist")
            if job["work_id"] != report.work_id or job["edition_id"] != report.edition_id:
                raise ValueError("report belongs to a different book")
            if str(job["track"]) == "full":
                counts["removed_existing"] = self._clear_existing_analysis(
                    connection,
                    work_id=report.work_id,
                )

            chapter_rows = connection.execute(
                select(chapters_table).where(
                    chapters_table.c.edition_id == report.edition_id
                )
            ).mappings().all()
            chapter_ids = {int(row["number"]): str(row["id"]) for row in chapter_rows}
            for chapter in report.chapters:
                connection.execute(
                    update(chapters_table)
                    .where(
                        chapters_table.c.edition_id == report.edition_id,
                        chapters_table.c.number == chapter.chapter_number,
                    )
                    .values(title=chapter.chapter_title[:300])
                )

            evidence_by_excerpt: dict[tuple[int, str], str] = {}
            has_distilled_clues = bool(report.clues)
            for item in report.evidence_index:
                if not item.citation.verified or item.citation.chapter not in chapter_ids:
                    continue
                evidence_id = _stable_id(
                    "evidence",
                    report.work_id,
                    item.evidence_id,
                )
                evidence_by_excerpt[
                    (item.citation.chapter, _normal_text(item.citation.excerpt))
                ] = evidence_id
                is_citation = has_distilled_clues or is_raw_citation_evidence(
                    title=item.title,
                    summary=item.summary,
                    source_type=item.source_type,
                    excerpt=item.citation.excerpt,
                )
                inserted = self._insert_once(
                    connection,
                    evidence_table,
                    {
                        "id": evidence_id,
                        "work_id": report.work_id,
                        "case_id": None,
                        "chapter_id": chapter_ids.get(item.citation.chapter),
                        "first_chapter": item.citation.chapter,
                        "title": item.title[:300],
                        "summary": item.summary,
                        "source_type": "citation" if is_citation else item.source_type[:40],
                        "status": item.status,
                        "citation": item.citation.model_dump(mode="json"),
                        "lifecycle": {
                            "role": "citation" if is_citation else "evidence",
                            "origin": "ai_analysis",
                            "verified": item.citation.verified,
                            "schema_version": report.schema_version,
                        },
                    },
                )
                counts["evidence" if inserted else "preserved_existing"] += 1

            self._write_cast(connection, report, evidence_by_excerpt, counts)

            for claim in self._aggregate_claims(report).values():
                claim_id = _stable_id(
                    "claim",
                    report.work_id,
                    claim.statement,
                )
                inserted = self._insert_once(
                    connection,
                    claims_table,
                    {
                        "id": claim_id,
                        "work_id": report.work_id,
                        "case_id": None,
                        "statement": claim.statement,
                        "status": claim.status,
                        "confidence": claim.confidence,
                        "introduced_chapter": claim.introduced_chapter,
                        "resolved_chapter": claim.resolved_chapter,
                        "reasoning_steps": [
                            f"kind:{claim.kind}",
                            *claim.reasoning,
                        ],
                    },
                )
                counts["claims" if inserted else "preserved_existing"] += 1
                for citation in claim.citations:
                    if not citation.verified:
                        continue
                    evidence_id = evidence_by_excerpt.get(
                        (citation.chapter, _normal_text(citation.excerpt))
                    )
                    if not evidence_id:
                        continue
                    link_exists = connection.execute(
                        select(claim_evidence.c.claim_id).where(
                            claim_evidence.c.claim_id == claim_id,
                            claim_evidence.c.evidence_id == evidence_id,
                        )
                    ).scalar_one_or_none()
                    if link_exists is None:
                        connection.execute(
                            insert(claim_evidence).values(
                                claim_id=claim_id,
                                evidence_id=evidence_id,
                                effect="supports",
                                weight=1.0,
                            )
                        )
                        counts["claim_links"] += 1

            case_ids_by_title: dict[str, str] = {}
            for index, mystery in enumerate(report.synthesis.mysteries, start=1):
                case_id = _stable_id(
                    "case",
                    report.work_id,
                    mystery,
                )
                case_ids_by_title[mystery.strip().casefold()] = case_id
                inserted = self._insert_once(
                    connection,
                    cases,
                    {
                        "id": case_id,
                        "work_id": report.work_id,
                        "parent_case_id": None,
                        "title": mystery[:300] or f"Mystery {index}",
                        "summary": mystery,
                        "status": "open",
                    },
                )
                counts["cases" if inserted else "preserved_existing"] += 1

            for clue in report.clues:
                row_values = self._clue_row_values(
                    work_id=report.work_id,
                    schema_version=report.schema_version,
                    clue=clue,
                    chapter_ids=chapter_ids,
                    case_ids_by_title=case_ids_by_title,
                )
                if row_values is None:
                    continue
                inserted = self._insert_once(connection, evidence_table, row_values)
                counts["clues" if inserted else "preserved_existing"] += 1

            cumulative_timeline: list[dict[str, Any]] = []
            for chapter in sorted(report.chapters, key=lambda c:c.chapter_number):
                cumulative_timeline.extend(
                    event.model_dump(mode="json") for event in chapter.events
                )
                snapshot_id = _stable_id(
                    "chapter-snapshot",
                    report.work_id,
                    chapter.chapter_number,
                )
                inserted = self._insert_once(
                    connection,
                    snapshots,
                    {
                        "id": snapshot_id,
                        "work_id": report.work_id,
                        "chapter": chapter.chapter_number,
                        "graph_payload": self._snapshot_cast(report, chapter.chapter_number),
                        "timeline_payload": cumulative_timeline,
                        "summary": chapter.summary,
                    },
                )
                counts[
                    "chapter_snapshots" if inserted else "preserved_existing"
                ] += 1

            current_work = connection.execute(
                select(works).where(works.c.id == report.work_id)
            ).mappings().one()
            work_values: dict[str, Any] = {
                "analysis_progress": 100,
                "status": "ready",
            }
            if not current_work["synopsis"]:
                work_values["synopsis"] = report.synthesis.overview
            connection.execute(
                update(works)
                .where(works.c.id == report.work_id)
                .values(**work_values)
            )
            result_payload = report.model_dump(mode="json") if len(report.chapters) < 128 else None
            graph = None
            if report.chapters:
                graph = knowledge_graph(
                    str(current_work["slug"]),
                    max(ch.chapter_number for ch in report.chapters),
                    report,
                )
            if result_payload is not None:
                result_payload["persistence"] = counts
                if graph is not None:
                    result_payload["knowledge_graph"] = graph.model_dump(mode="json")
            else:
                result_payload = checkpoint_store.report_value(connection, report, graph, counts)
            if checkpoint_store.TABLE in self.metadata.tables:
                items = self.table(checkpoint_store.TABLE)
                connection.execute(delete(items).where(items.c.job_id == job_id))
            connection.execute(
                update(jobs)
                .where(jobs.c.id == job_id)
                .values(
                    status="completed",
                    stage="completed",
                    progress=100,
                    error=None,
                    result_summary=result_payload,
                )
            )
            close_in_transaction(connection,self.billing_token,True)
        self._previous.pop(job_id, None)
        self._summary_metadata.pop(job_id, None)
        return counts

    @staticmethod
    def _clue_row_values(
        *,
        work_id: str,
        schema_version: str,
        clue: ClueFinding,
        chapter_ids: dict[int, str],
        case_ids_by_title: dict[str, str],
    ) -> dict[str, Any] | None:
        verified_citations = [c for c in clue.citations if c.verified]
        if not verified_citations:
            return None
        verified_citations.sort(key=lambda item: (item.chapter, item.start_char or 0))
        primary = verified_citations[0]
        first_chapter = min(clue.first_chapter, primary.chapter)
        matched_case_id = next(
            (
                case_ids_by_title[title.strip().casefold()]
                for title in clue.related_cases
                if title.strip().casefold() in case_ids_by_title
            ),
            None,
        )
        clue_row_id = _stable_id(
            "clue",
            work_id,
            clue.clue_id or f"{first_chapter}:{clue.category}:{clue.title}",
        )
        return {
            "id": clue_row_id,
            "work_id": work_id,
            "case_id": matched_case_id,
            "chapter_id": chapter_ids.get(first_chapter),
            "first_chapter": first_chapter,
            "title": clue.title[:300],
            "summary": clue.summary,
            "source_type": clue.category[:40],
            "status": clue.status,
            "citation": primary.model_dump(mode="json"),
            "lifecycle": {
                "role": "clue",
                "origin": "ai_clue_extraction",
                "verified": True,
                "schema_version": schema_version,
                "clue_id": clue.clue_id,
                "category": clue.category,
                "reasoning_value": clue.reasoning_value,
                "lifecycle_stage": clue.lifecycle_stage,
                "resolved_chapter": clue.resolved_chapter,
                "related_people": list(clue.related_people),
                "related_events": list(clue.related_events),
                "related_cases": list(clue.related_cases),
                "related_claims": list(clue.related_claims),
                "lifecycle_history": [
                    step.model_dump(mode="json") for step in clue.lifecycle_history
                ],
                "citations": [c.model_dump(mode="json") for c in verified_citations],
            },
        }

    def load_completed_report(self, job_id: str) -> tuple[dict[str, Any], BookAnalysis]:
        jobs = self.table("analysis_jobs")
        works = self.table("works")
        chapters_table = self.table("chapters")
        snapshots = self.table("chapter_snapshots")
        people_table = self.table("people")
        evidence_table = self.table("evidence")
        claims_table = self.table("claims")
        cases_table = self.table("cases")

        with self.engine.connect() as connection:
            job = connection.execute(
                select(jobs).where(jobs.c.id == job_id)
            ).mappings().one_or_none()
            if job is None:
                raise LookupError(f"analysis job {job_id} does not exist")
            if str(job["status"]) != "completed":
                raise ValueError(f"analysis job {job_id} is not completed")
            raw = _json_value(job["result_summary"])
            raw_dict = dict(raw) if isinstance(raw, dict) else {}
            if isinstance(raw_dict.get("chapters"), list) and raw_dict.get("chapters"):
                report = BookAnalysis.model_validate(
                    {k: v for k, v in raw_dict.items() if k in BookAnalysis.model_fields}
                )
                return raw_dict, report

            # Fallback for legacy works whose result_summary omitted chapters:
            # reconstruct a reusable BookAnalysis from persisted relational tables.
            work = connection.execute(
                select(works).where(works.c.id == job["work_id"])
            ).mappings().one()
            chapter_rows = connection.execute(
                select(chapters_table)
                .where(chapters_table.c.edition_id == job["edition_id"])
                .order_by(chapters_table.c.number)
            ).mappings().all()
            snapshot_rows = connection.execute(
                select(snapshots)
                .where(snapshots.c.work_id == job["work_id"])
                .order_by(snapshots.c.chapter)
            ).mappings().all()
            people_rows = connection.execute(
                select(people_table).where(people_table.c.work_id == job["work_id"])
            ).mappings().all()
            evidence_rows = connection.execute(
                select(evidence_table).where(evidence_table.c.work_id == job["work_id"])
            ).mappings().all()
            claim_rows = connection.execute(
                select(claims_table).where(claims_table.c.work_id == job["work_id"])
            ).mappings().all()
            case_rows = connection.execute(
                select(cases_table).where(cases_table.c.work_id == job["work_id"])
            ).mappings().all()

        snapshot_by_ch = {int(row["chapter"]): row for row in snapshot_rows}
        chapter_numbers = sorted(
            {
                *(int(row["number"]) for row in chapter_rows),
                *snapshot_by_ch.keys(),
                *(int(row["first_chapter"]) for row in evidence_rows),
            }
        )
        if not chapter_numbers:
            raise ValueError(f"analysis job {job_id} has no persisted chapters to reuse")

        title_by_ch = {int(row["number"]): str(row["title"] or f"第 {row['number']} 章") for row in chapter_rows}
        evidence_by_ch: dict[int, list[EvidenceFinding]] = {}
        evidence_index: list[EvidenceFinding] = []
        for row in evidence_rows:
            cit = _json_value(row["citation"])
            if not isinstance(cit, dict) or not str(cit.get("excerpt") or "").strip():
                continue
            citation = SourceCitation(
                chapter=int(cit.get("chapter") or row["first_chapter"]),
                excerpt=str(cit["excerpt"])[:500],
                start_char=cit.get("start_char"),
                end_char=cit.get("end_char"),
                page=cit.get("page"),
                locator=dict(cit.get("locator") or {}),
                verified=bool(cit.get("verified", True)),
            )
            finding = EvidenceFinding(
                evidence_id=str(row["id"]),
                title=str(row["title"] or ""),
                summary=str(row["summary"] or ""),
                source_type=str(row["source_type"] or "text"),
                status=row["status"] if row["status"] in ("confirmed", "inferred", "disputed", "uncertain") else "uncertain",
                citation=citation,
            )
            evidence_index.append(finding)
            evidence_by_ch.setdefault(citation.chapter, []).append(finding)

        people_by_ch: dict[int, list[PersonFinding]] = {}
        for row in people_rows:
            ch_num = int(row["first_chapter"] or 1)
            people_by_ch.setdefault(ch_num, []).append(
                PersonFinding(
                    name=str(row["canonical_name"]),
                    role=str(row["role"] or ""),
                    description=str(row["description"] or ""),
                    first_chapter=ch_num,
                )
            )

        reconstructed_chapters = [
            ChapterAnalysis(
                chapter_number=ch_num,
                chapter_title=title_by_ch.get(ch_num, f"第 {ch_num} 章"),
                summary=str((snapshot_by_ch.get(ch_num) or {}).get("summary") or ""),
                people=people_by_ch.get(ch_num, []),
                evidence=evidence_by_ch.get(ch_num, []),
            )
            for ch_num in chapter_numbers
        ]
        reconstructed_claims = [
            ClaimFinding(
                statement=str(row["statement"]),
                kind="analysis_inference",
                status=row["status"] if row["status"] in ("confirmed", "inferred", "disputed", "uncertain") else "inferred",
                confidence=float(row["confidence"] or 0.5),
                introduced_chapter=int(row["introduced_chapter"] or 1),
                resolved_chapter=row["resolved_chapter"],
            )
            for row in claim_rows
        ]
        report = BookAnalysis(
            schema_version=str(raw_dict.get("schema_version") or "1.0"),
            work_id=str(job["work_id"]),
            edition_id=str(job["edition_id"]),
            title=str(work["title"]),
            author=str(work["author"]),
            chapters=reconstructed_chapters,
            synthesis=BookSynthesis(
                overview=str(work["synopsis"] or ""),
                mysteries=[str(row["title"]) for row in case_rows if row["title"]],
                claims=reconstructed_claims,
            ),
            reconciliation=ReconciliationResult(final_claims=reconstructed_claims),
            evidence_index=evidence_index,
            audit=EvidenceAudit(),
        )
        return raw_dict, report

    def replace_work_clues(
        self,
        job_id: str,
        report: BookAnalysis,
        clues: list[ClueFinding],
        *,
        refresh_meta: dict[str, Any] | None = None,
    ) -> dict[str, int]:
        """Atomically replace distilled clues for an existing completed work without touching raw citations."""
        jobs = self.table("analysis_jobs")
        works = self.table("works")
        chapters_table = self.table("chapters")
        cases_table = self.table("cases")
        evidence_table = self.table("evidence")

        counts = {
            "removed_clues": 0,
            "inserted_clues": 0,
            "preserved_citations": 0,
            "knowledge_nodes": 0,
            "knowledge_edges": 0,
        }
        with self.engine.begin() as connection:
            connection.execute(update(works).where(works.c.id == report.work_id).values(updated_at=works.c.updated_at))
            job = connection.execute(
                select(jobs).where(jobs.c.id == job_id)
            ).mappings().one_or_none()
            if job is None:
                raise LookupError(f"analysis job {job_id} does not exist")
            if job["work_id"] != report.work_id or job["edition_id"] != report.edition_id:
                raise ValueError("report belongs to a different book")
            work = connection.execute(
                select(works).where(works.c.id == report.work_id)
            ).mappings().one()

            chapter_rows = connection.execute(
                select(chapters_table).where(
                    chapters_table.c.edition_id == report.edition_id
                )
            ).mappings().all()
            chapter_ids = {int(row["number"]): str(row["id"]) for row in chapter_rows}

            case_rows = connection.execute(
                select(cases_table).where(cases_table.c.work_id == report.work_id)
            ).mappings().all()
            case_ids_by_title = {
                str(row["title"]).strip().casefold(): str(row["id"])
                for row in case_rows
                if row["title"]
            }

            existing_rows = connection.execute(
                select(evidence_table).where(evidence_table.c.work_id == report.work_id)
            ).mappings().all()
            old_clue_ids: list[str] = []
            for row in existing_rows:
                lifecycle = _json_value(row["lifecycle"])
                if is_clue_lifecycle(lifecycle):
                    old_clue_ids.append(str(row["id"]))
                else:
                    counts["preserved_citations"] += 1
                    next_lifecycle = dict(lifecycle) if isinstance(lifecycle, dict) else {}
                    if next_lifecycle.get("role") != "citation":
                        next_lifecycle["role"] = "citation"
                        connection.execute(
                            update(evidence_table)
                            .where(evidence_table.c.id == row["id"])
                            .values(lifecycle=next_lifecycle)
                        )
            if old_clue_ids:
                res = connection.execute(
                    delete(evidence_table).where(evidence_table.c.id.in_(old_clue_ids))
                )
                counts["removed_clues"] = max(res.rowcount or 0, 0)

            schema_version = "2.1" if clues else report.schema_version
            for clue in clues:
                row_values = self._clue_row_values(
                    work_id=report.work_id,
                    schema_version=schema_version,
                    clue=clue,
                    chapter_ids=chapter_ids,
                    case_ids_by_title=case_ids_by_title,
                )
                if row_values is None:
                    continue
                if self._insert_once(connection, evidence_table, row_values):
                    counts["inserted_clues"] += 1

            current_raw = _json_value(job["result_summary"])
            if isinstance(current_raw,dict) and current_raw.get("chapters"):
                report = BookAnalysis.model_validate({k:v for k,v in current_raw.items() if k in BookAnalysis.model_fields})
            updated_report = report.model_copy(
                update={"schema_version": schema_version, "clues": clues}
            )
            result_payload = (
                dict(current_raw)
                if isinstance(current_raw, dict)
                else updated_report.model_dump(mode="json")
            )
            result_payload["schema_version"] = schema_version
            result_payload["clues"] = [c.model_dump(mode="json") for c in clues]
            if refresh_meta:
                engine_meta = dict(result_payload.get("engine") or {})
                engine_meta["clue_refresh"] = refresh_meta
                result_payload["engine"] = engine_meta
            if updated_report.chapters:
                graph = knowledge_graph(
                    str(work["slug"]),
                    max(ch.chapter_number for ch in updated_report.chapters),
                    updated_report,
                )
                result_payload["knowledge_graph"] = graph.model_dump(mode="json")
                counts["knowledge_nodes"] = len(graph.nodes)
                counts["knowledge_edges"] = len(graph.edges)

            connection.execute(
                update(jobs)
                .where(jobs.c.id == job_id)
                .values(result_summary=result_payload)
            )
            close_in_transaction(connection,self.billing_token,True)
        return counts

    def finish_identity_refresh(
        self,
        job_id: str,
        token: str,
        report: BookAnalysis | None,
        meta: dict,
    ) -> dict[str, int]:
        """Publish all projections together. A late worker cannot replace a newer edition."""
        jobs, works = self.table("analysis_jobs"), self.table("works")
        snapshots, people = self.table("chapter_snapshots"), self.table("people")
        aliases, relations = self.table("person_aliases"), self.table("person_relations")
        evidence = self.table("evidence")
        counts = {"people": 0, "aliases": 0, "relations": 0, "preserved_existing": 0}
        with self.engine.begin() as conn:
            work_id = conn.scalar(select(jobs.c.work_id).where(jobs.c.id == job_id))
            conn.execute(
                update(works).where(works.c.id == work_id).values(updated_at=works.c.updated_at)
            )
            job = (
                conn.execute(select(jobs).where(jobs.c.id == job_id).with_for_update())
                .mappings()
                .one()
            )
            raw = dict(_json_value(job["result_summary"]))
            state = raw.get("identity_refresh", {})
            if state.get("token") != token or state.get("status") != "running":
                raise ValueError("人物整理任务已过期")
            if report is not None:
                latest = conn.scalar(
                    select(jobs.c.id)
                    .where(jobs.c.work_id == work_id)
                    .order_by(jobs.c.created_at.desc(), jobs.c.id.desc())
                    .limit(1)
                )
                if (
                    latest != job_id
                    or job["status"] != "completed"
                    or job["track"] != "full"
                    or report.work_id != work_id
                    or job["edition_id"] != report.edition_id
                ):
                    raise ValueError("作品版本或任务已变更")
                current = BookAnalysis.model_validate(
                    {k: v for k, v in raw.items() if k in BookAnalysis.model_fields}
                )
                if (
                    current.chapters != report.chapters
                    or current.investigation != report.investigation
                ):
                    raise ValueError("人物依据已变化")
                current.identity_links = report.identity_links
                numbers = {ch.chapter_number for ch in current.chapters}
                existing = set(
                    conn.scalars(select(snapshots.c.chapter).where(snapshots.c.work_id == work_id))
                )
                if not numbers or len(numbers) != len(current.chapters) or existing - numbers:
                    raise ValueError("章节快照和分析报告不匹配")
                if not any(ch.people for ch in current.chapters):
                    raise ValueError("报告没有可整理的人物记录")
                by_excerpt = {}
                for row in conn.execute(
                    select(evidence).where(evidence.c.work_id == work_id)
                ).mappings():
                    q = _json_value(row["citation"])
                    if (
                        isinstance(q, dict)
                        and q.get("verified")
                        and not is_clue_lifecycle(row["lifecycle"])
                    ):
                        by_excerpt[(q["chapter"], _normal_text(q["excerpt"]))] = row["id"]
                conn.execute(delete(relations).where(relations.c.work_id == work_id))
                conn.execute(
                    delete(aliases).where(
                        aliases.c.person_id.in_(
                            select(people.c.id).where(people.c.work_id == work_id)
                        )
                    )
                )
                conn.execute(delete(people).where(people.c.work_id == work_id))
                self._write_cast(conn, current, by_excerpt, counts)
                if not counts["people"] or counts["preserved_existing"]:
                    raise ValueError("人物写入结果异常")
                timeline = []
                for ch in sorted(current.chapters, key=lambda ch: ch.chapter_number):
                    number = ch.chapter_number
                    timeline.extend(e.model_dump(mode="json") for e in ch.events)
                    payload = self._snapshot_cast(current, number)
                    if number in existing:
                        conn.execute(
                            update(snapshots)
                            .where(snapshots.c.work_id == work_id, snapshots.c.chapter == number)
                            .values(graph_payload=payload)
                        )
                    else:
                        self._insert_once(
                            conn,
                            snapshots,
                            {
                                "id": _stable_id("chapter-snapshot", work_id, number),
                                "work_id": work_id,
                                "chapter": number,
                                "graph_payload": payload,
                                "timeline_payload": timeline,
                                "summary": ch.summary,
                            },
                        )
                slug = conn.scalar(select(works.c.slug).where(works.c.id == work_id))
                raw["knowledge_graph"] = knowledge_graph(slug, max(numbers), current).model_dump(
                    mode="json"
                )
                raw["identity_links"] = [
                    link.model_dump(mode="json") for link in report.identity_links
                ]
                raw["persistence"] = {
                    **(raw.get("persistence") or {}),
                    **{k: counts[k] for k in ("people", "aliases", "relations")},
                }
            raw["identity_refresh"] = {
                **meta,
                "status": "completed" if report else "failed",
                "finished_at": datetime.now(UTC).isoformat(),
            }
            conn.execute(update(jobs).where(jobs.c.id == job_id).values(result_summary=raw))
            close_in_transaction(conn,self.billing_token,report is not None)
        return counts
