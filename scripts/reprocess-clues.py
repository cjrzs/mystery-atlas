"""Reprocess historical completed works into separated clues + supporting evidence.

Reuses already-completed chapter/book analysis results instead of re-running the
full pipeline, minimizing model token cost while upgrading clues, lifecycles,
and knowledge-graph links.
"""

from __future__ import annotations

import argparse
from dataclasses import replace
from pathlib import Path
import sys

from sqlalchemy import create_engine, select

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT / "apps" / "api" / "src"))
sys.path.insert(0, str(PROJECT_ROOT / "workers" / "analyzer" / "src"))

from mystery_atlas_analyzer.clues import is_clue_lifecycle, is_raw_citation_evidence  # noqa: E402
from mystery_atlas_analyzer.repository import SQLAlchemyAnalysisRepository  # noqa: E402
from mystery_atlas_analyzer.runner import run_clue_refresh_job  # noqa: E402
from mystery_atlas_analyzer.settings import AnalyzerSettings  # noqa: E402


def _target_jobs(
    repo: SQLAlchemyAnalysisRepository,
    *,
    slug: str | None,
    work_id: str | None,
    skip_existing: bool,
) -> list[dict]:
    jobs = repo.table("analysis_jobs")
    works = repo.table("works")
    evidence = repo.table("evidence")

    with repo.engine.connect() as conn:
        work_query = select(works)
        if slug:
            work_query = work_query.where(works.c.slug == slug)
        if work_id:
            work_query = work_query.where(works.c.id == work_id)
        work_rows = conn.execute(work_query.order_by(works.c.updated_at.desc())).mappings().all()

        targets: list[dict] = []
        for work in work_rows:
            job = conn.execute(
                select(jobs)
                .where(
                    jobs.c.work_id == work["id"],
                    jobs.c.status == "completed",
                    jobs.c.track == "full",
                )
                .order_by(jobs.c.updated_at.desc())
                .limit(1)
            ).mappings().first()
            if job is None:
                continue
            ev_rows = conn.execute(
                select(evidence).where(evidence.c.work_id == work["id"])
            ).mappings().all()
            distilled = sum(1 for row in ev_rows if is_clue_lifecycle(row["lifecycle"]))
            raw_citations = sum(
                1
                for row in ev_rows
                if is_raw_citation_evidence(
                    title=str(row["title"] or ""),
                    summary=str(row["summary"] or ""),
                    source_type=str(row["source_type"] or ""),
                    excerpt=str((row["citation"] or {}).get("excerpt", ""))
                    if isinstance(row["citation"], dict)
                    else "",
                    lifecycle=row["lifecycle"],
                )
            )
            if skip_existing and distilled > 0:
                continue
            targets.append(
                {
                    "job_id": str(job["id"]),
                    "work_id": str(work["id"]),
                    "slug": str(work["slug"]),
                    "title": str(work["title"]),
                    "total_evidence": len(ev_rows),
                    "distilled_clues": distilled,
                    "raw_citations": raw_citations,
                }
            )
    return targets


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--slug", default=None, help="Reprocess a single work by slug.")
    parser.add_argument("--work-id", default=None, help="Reprocess a single work by work_id.")
    parser.add_argument("--all", action="store_true", help="Reprocess all completed works.")
    parser.add_argument(
        "--skip-existing",
        action="store_true",
        help="Skip works that already have distilled clue records.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Inspect existing evidence/citation ratios without invoking AI models.",
    )
    parser.add_argument(
        "--model",
        default=None,
        help="Override model name (defaults to MYSTERY_ATLAS_AI_READING_MODEL / deepseek-flash).",
    )
    parser.add_argument(
        "--database-url",
        default=None,
        help="Override database URL (defaults to MYSTERY_ATLAS_DATABASE_URL).",
    )
    args = parser.parse_args()
    if not (args.slug or args.work_id or args.all):
        parser.error("Provide --slug, --work-id, or --all")

    settings = AnalyzerSettings.from_env()
    if args.database_url:
        settings = replace(settings, database_url=args.database_url)
    repo = SQLAlchemyAnalysisRepository(engine=create_engine(settings.database_url, pool_pre_ping=True))

    targets = _target_jobs(
        repo,
        slug=args.slug,
        work_id=args.work_id,
        skip_existing=args.skip_existing,
    )
    if not targets:
        print("No matching completed works found.")
        return

    for item in targets:
        print(
            f"[{item['slug']}] {item['title']} | "
            f"evidence={item['total_evidence']} raw_citations={item['raw_citations']} "
            f"distilled_clues={item['distilled_clues']}",
            flush=True,
        )
        if args.dry_run:
            continue
        result = run_clue_refresh_job(
            item["job_id"],
            settings=settings,
            repository=repo,
            model_override=args.model,
        )
        counts = result["persistence"]
        cost = result["refresh"].get("estimated_cny")
        print(
            f"  -> updated clues={counts['inserted_clues']} "
            f"(removed={counts['removed_clues']}, preserved_citations={counts['preserved_citations']}) "
            f"kg={counts['knowledge_nodes']}n/{counts['knowledge_edges']}e "
            f"elapsed_ms={result['refresh']['elapsed_ms']} cost_cny={cost}",
            flush=True,
        )


if __name__ == "__main__":
    main()
