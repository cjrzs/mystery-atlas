"""Build model input from one edition. Only reader blocks can become citations."""

import heapq
import re
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import AnalysisJob, BookImport
from .parsers import ensure_chapter_blocks

MAX_CONTEXT = 16000
WINDOW = 480


@dataclass(frozen=True)
class Passage:
    chapter: int
    block: int
    text: str


def passages(book: BookImport, ceiling: int) -> list[Passage]:
    result = []
    for chapter in book.chapters[:ceiling]:
        blocks = ensure_chapter_blocks(chapter, source_format=book.source_format)["blocks"]
        for index, block in enumerate(blocks, 1):
            if block.get("type") not in {"paragraph", "quote", "pre", "heading"}:
                continue
            text = (block.get("text") or "").strip()
            for start in range(0, len(text), WINDOW - 60):
                result.append(Passage(chapter["number"], index, text[start : start + WINDOW]))
                if start + WINDOW >= len(text):
                    break
    return result


def tokens(text: str) -> set[str]:
    terms = set()
    for word in re.findall(r"[\u3400-\u9fff]+|[a-z0-9]+", text.casefold()):
        if word[0].isascii() or len(word) == 1:
            terms.add(word)
        else:
            terms.update(word[i : i + 2] for i in range(len(word) - 1))
    return terms


def analysis_query(book: BookImport, field):
    return (
        select(field)
        .where(
            AnalysisJob.work_id == book.work_id,
            AnalysisJob.result_summary["work_id"].as_string() == book.work_id,
            AnalysisJob.result_summary["edition_id"].as_string() == book.edition_id,
            AnalysisJob.edition_id == book.edition_id,
            AnalysisJob.track == "full",
            AnalysisJob.status == "completed",
            AnalysisJob.structure_version == book.structure_version,
        )
        .order_by(AnalysisJob.updated_at.desc(), AnalysisJob.id.desc())
        .limit(1)
    )


def graph_anchors(
    session: Session, book: BookImport, ceiling: int, query: str
) -> dict[int, set[str]]:
    """Use chapter-local graph hits only to rank verbatim passages. Never send graph prose."""
    chapters = session.scalar(analysis_query(book, AnalysisJob.result_summary["chapters"]))
    hits: dict[int, set[str]] = {}
    if not isinstance(chapters, list):
        return hits
    terms = tokens(query)
    for chapter in chapters:
        number = chapter.get("chapter_number") if isinstance(chapter, dict) else None
        if type(number) is not int or not 1 <= number <= ceiling:
            continue
        for group in ("people", "relations", "evidence", "events"):
            entries = chapter.get(group)
            if not isinstance(entries, list):
                continue
            for item in entries:
                if not isinstance(item, dict) or not isinstance(item.get("citations"), list):
                    continue
                first = item.get("first_chapter", number)
                if type(first) is not int or not 1 <= first <= number:
                    continue
                keys = ("name", "source", "target", "label", "title", "summary", "role")
                if not terms.intersection(tokens(" ".join(str(item.get(k, "")) for k in keys))):
                    continue
                for cite in item["citations"]:
                    if not isinstance(cite, dict) or cite.get("chapter") != number:
                        continue
                    quote = cite.get("excerpt")
                    if cite.get("verified") is True and isinstance(quote, str) and len(quote) >= 5:
                        hits.setdefault(number, set()).add(quote[:48])
    return hits


def retrieve(
    blocks: list[Passage], anchors: dict[int, set[str]], question: str, context: str
) -> list[Passage]:
    direct, related = tokens(question), tokens(context)
    ceiling = blocks[-1].chapter
    # Fixed-size anchors and query windows bound the work per passage.
    hints = {ch: heapq.nsmallest(32, quotes) for ch, quotes in anchors.items()}
    scores = []
    for block in blocks:
        words = tokens(block.text)
        score = 4 * len(words & direct) + 2 * len(words & related)
        if any(q in block.text for q in hints.get(block.chapter, ())):
            score += 5
        scores.append(score + int(block.chapter == ceiling))
    selected: set[int] = set()
    remaining = MAX_CONTEXT
    for i in heapq.nlargest(200, range(len(scores)), key=scores.__getitem__):
        for j in (i, i - 1, i + 1):
            if j < 0 or j >= len(blocks) or j in selected or blocks[j].chapter != blocks[i].chapter:
                continue
            cost = len(blocks[j].text) + 32
            if cost <= remaining:
                selected.add(j)
                remaining -= cost
    return [blocks[i] for i in sorted(selected)]
