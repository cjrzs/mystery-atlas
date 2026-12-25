"""Full-book evidence assembly, used exclusively after explicit truth confirmation."""

import heapq
import json
import re
from collections import defaultdict
from dataclasses import asdict

from mystery_atlas_analyzer.contracts import BookAnalysis, SourceCitation
from pydantic import ValidationError
from sqlalchemy.orm import Session

from .assistant_context import Passage, analysis_query, tokens
from .models import AnalysisJob, BookImport

SOURCE_BUDGET = 100_000
REPORT_BUDGET = 42_000
CORE = {"truth", "trick", "deduction"}


def completed_report(db: Session, book: BookImport) -> BookAnalysis | None:
    raw = db.scalar(analysis_query(book, AnalysisJob.result_summary))
    if not isinstance(raw, dict):
        return None
    try:
        report = BookAnalysis.model_validate(
            {key: raw[key] for key in BookAnalysis.model_fields if key in raw}
        )
    except ValidationError:
        return None
    numbers = sorted(ch.chapter_number for ch in report.chapters)
    if numbers != list(range(1, len(book.chapters) + 1)):
        return None
    return report


def normalize(text: str) -> str:
    return re.sub(r"[\W_]", "", text.casefold())


def report_notes(report: BookAnalysis, query: str):
    """Keep complete case mechanics first. Omit raw prompts, logs and rejected claims."""
    notes = []
    terms = tokens(query)

    def add(priority, data, citations=()):
        overlap = len(tokens(str(data)) & terms)
        notes.append((priority, -overlap, data, citations))

    synthesis = report.synthesis
    audit = report.reconciliation
    add(0, {"overview": synthesis.overview})
    for fact in report.investigation:
        add(
            0 if fact.kind in CORE else 2,
            fact.model_dump(exclude={"citations"}, exclude_defaults=True)
            | {"status": fact.status, "premises": fact.premises},
            fact.citations,
        )
    for claim in audit.final_claims:
        add(1, claim.model_dump(exclude={"citations"}), claim.citations)
    for clue in report.clues:
        add(
            3,
            clue.model_dump(
                include={
                    "title",
                    "summary",
                    "category",
                    "reasoning_value",
                    "lifecycle_stage",
                    "status",
                    "first_chapter",
                    "resolved_chapter",
                }
            ),
            clue.citations,
        )
    for label, entries in (
        ("contradiction", audit.contradictions + synthesis.contradictions),
        ("uncertainty", audit.uncertainties + synthesis.uncertainties),
        ("foreshadowing", synthesis.foreshadowing),
    ):
        for entry in dict.fromkeys(entries):
            add(2, {label: entry})
    for ch in report.chapters:
        add(4, {"chapter": ch.chapter_number, "summary": ch.summary})
    return sorted(notes, key=lambda note: note[:2])


def build_replay(
    report: BookAnalysis | None, blocks: list[Passage], question: str, context: str
) -> dict:
    """Resolve verified report quotes back to numbered, unchanged reader passages."""
    candidates = report_notes(report, question) if report else []
    prefixes = set()
    for _, _, _, citations in candidates:
        for cite in citations:
            if cite.verified:
                excerpt = normalize(cite.excerpt)
                prefixes.update(
                    (cite.chapter, fragment[:8]) for fragment in (excerpt[:36], excerpt[-36:])
                )

    by_chapter: dict[int, list[int]] = defaultdict(list)
    lookup: dict[tuple[int, str], list[int]] = defaultdict(list)
    normalized = {}
    costs = {}
    for index, passage in enumerate(blocks, 1):
        by_chapter[passage.chapter].append(index)
        costs[index] = len(passage.text) + 42
        normalized[index] = normalize(passage.text)
        # A short prefix identifies candidate windows. Check the match before linking.
        if report:
            lookup_text = normalized[index]
            for j in range(len(lookup_text) - 7):
                key = (passage.chapter, lookup_text[j : j + 8])
                if (
                    key in prefixes
                    and len(lookup[key]) < 64
                    and (not lookup[key] or lookup[key][-1] != index)
                ):
                    lookup[key].append(index)

    def locate(citation: SourceCitation) -> list[int]:
        if not citation.verified or citation.chapter not in by_chapter:
            return []
        needle = normalize(citation.excerpt)
        if len(needle) < 8:
            return []
        found = []
        # A quotation can straddle a reader-block or 480-character window boundary.
        for fragment in (needle[:36], needle[-36:]):
            for index in lookup.get((citation.chapter, fragment[:8]), ()):
                if fragment in normalized[index]:
                    found.append(index)
                    break
        return list(dict.fromkeys(found))

    notes, weight = [], {}
    remaining = REPORT_BUDGET
    if report:
        for priority, _, note, quotes in candidates:
            refs = list(dict.fromkeys(i for quote in quotes for i in locate(quote)))
            cost = len(json.dumps(note, ensure_ascii=False)) + 32 + 8 * len(refs)
            if cost > remaining:
                continue
            remaining -= cost
            notes.append({**note, "refs": refs})
            for i in refs:
                weight.setdefault(i, 5 - priority)

    selected = set(costs)
    complete = sum(costs.values()) <= SOURCE_BUDGET
    if not complete:
        selected.clear()
        remaining = SOURCE_BUDGET
        terms = tokens(question + " " + context)

        def include(i: int):
            nonlocal remaining
            if i not in selected and costs[i] <= remaining:
                selected.add(i)
                remaining -= costs[i]

        # Reserve space for direct question matches and the closing reconstruction,
        # even when a book has hundreds of quoted clues.
        for i in sorted(weight, key=weight.get, reverse=True):
            if remaining < SOURCE_BUDGET // 2:
                break
            include(i)
        ending_allowance = remaining // 2
        for i in range(len(blocks), 0, -1):
            if costs[i] > ending_allowance:
                break
            if i not in selected:
                ending_allowance -= costs[i]
                include(i)
        scores = {i: len(tokens(blocks[i - 1].text) & terms) + 2 * weight.get(i, 0) for i in costs}
        for i in heapq.nlargest(400, scores, key=scores.get):
            include(i)
            for j in (i - 1, i + 1):
                if j in costs and blocks[j - 1].chapter == blocks[i - 1].chapter:
                    include(j)
        for note in notes:
            note["refs"] = [i for i in note["refs"] if i in selected]

    return {
        "analysis": notes,
        "complete_text": complete,
        "sources": {i: asdict(blocks[i - 1]) for i in sorted(selected)},
    }


def report_entries(data: dict):
    """Expose the analyst's attributed findings separately from generated commentary."""
    kinds = {"truth": "案件真相", "trick": "诡计还原", "deduction": "推理链"}
    statuses = {"confirmed": "报告确认", "inferred": "报告推断", "uncertain": "报告存疑"}
    for kind, section in kinds.items():
        for note in data["analysis"]:
            if note.get("kind") != kind or not note.get("refs"):
                continue
            lines = [note["detail"]]
            if note.get("premises"):
                lines.append("推理依据包括" + "、".join(note["premises"]) + "。")
            if note.get("review_note"):
                lines.append("复核说明\n" + note["review_note"])
            yield {
                "section": section,
                "report_title": note["title"],
                "basis": statuses[note["status"]],
                "text": "\n\n".join(lines),
                "report_used": True,
                "complete_text": data["complete_text"],
                "sources": [data["sources"][i] for i in note["refs"]],
            }
