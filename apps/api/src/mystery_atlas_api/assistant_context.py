"""Build model input from one edition. Only reader blocks can become citations."""

import heapq
import re
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from .assistant_quantities import COUNT_QUESTION
from .assistant_usage import DISCUSSION_RE, requests_quote
from .models import AnalysisJob, BookImport
from .parsers import ensure_chapter_blocks

MAX_CONTEXT = 16000
WINDOW = 480
OVERVIEW_RE = re.compile(
    r"讲了什么|说了什么|写了什么|什么故事|什么内容|主要内容|主要讲|剧情|梗概|大意|简介|概要|概览|故事线|主线|脉络"
    r"|目前发生了什么|前面.{0,6}发生了什么|前几章.{0,6}(?:讲|说|写|发生)"
    r"|这本书.{0,6}(?:讲|说|写|关于)|这本小说.{0,6}(?:讲|说|写|关于)"
    r"|(?:总结|概括|梳理).{0,8}(?:故事|剧情|脉络|主线|前几章|目前|内容|全书|这本)"
    r"|\b(?:what is this book about|story so far|plot summary|summarize|overview)\b",
    re.IGNORECASE,
)


def is_overview_question(question: str) -> bool:
    return bool(
        OVERVIEW_RE.search(question or "")
        and not DISCUSSION_RE.search(question or "")
        and not COUNT_QUESTION.search(question or "")
        and not requests_quote(question or "")
    )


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


def chapter_summaries(session: Session, book: BookImport, ceiling: int) -> list[dict]:
    """Return spoiler-safe chapter-local summaries strictly within 1..ceiling."""
    chapters = session.scalar(analysis_query(book, AnalysisJob.result_summary["chapters"]))
    if not isinstance(chapters, list):
        return []
    result: list[dict] = []
    for ch in chapters:
        if not isinstance(ch, dict):
            continue
        number = ch.get("chapter_number")
        if type(number) is not int or not 1 <= number <= ceiling:
            continue
        summary = str(ch.get("summary") or "").strip()
        key_points = [
            str(item).strip()[:160]
            for item in (ch.get("key_points") or [])
            if isinstance(item, str) and item.strip()
        ][:4]
        events = [
            str(ev.get("summary") or "").strip()[:160]
            for ev in (ch.get("events") or [])
            if isinstance(ev, dict) and str(ev.get("summary") or "").strip()
        ][:4]
        if not summary and not key_points and not events:
            continue
        entry: dict = {
            "chapter": number,
            "title": str(ch.get("chapter_title") or f"第 {number} 章").strip()[:80],
            "summary": summary[:480],
        }
        if key_points:
            entry["key_points"] = key_points
        elif events:
            entry["events"] = events
        result.append(entry)
    return sorted(result, key=lambda item: item["chapter"])


def sample_passages(blocks: list[Passage], ceiling: int, max_items: int = 24) -> list[Passage]:
    """Evenly sample representative passages across chapters 1..ceiling for overview queries."""
    by_chapter: dict[int, list[Passage]] = {}
    for p in blocks:
        if 1 <= p.chapter <= ceiling:
            by_chapter.setdefault(p.chapter, []).append(p)
    if not by_chapter:
        return []
    chapters = sorted(by_chapter)
    per_chapter = max(1, max_items // len(chapters))
    picked: list[Passage] = []
    for ch in chapters:
        items = by_chapter[ch]
        if len(items) <= per_chapter:
            picked.extend(items)
        elif per_chapter == 1:
            picked.append(items[0])
        else:
            step = max(1, (len(items) - 1) // (per_chapter - 1))
            chosen = [items[min(i * step, len(items) - 1)] for i in range(per_chapter)]
            picked.extend(dict.fromkeys(chosen))
    return list(dict.fromkeys(picked))[:max_items]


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
    # fit() consumes this sequence in priority order. Keep the best hits first.
    selected: dict[int, None] = {}
    remaining = MAX_CONTEXT
    for i in heapq.nlargest(200, range(len(scores)), key=scores.__getitem__):
        # Short exchanges often place the answer one line after a clarifying question.
        adjacent = (i, i - 1, i + 1)
        if i + 1 < len(blocks) and len(blocks[i + 1].text) <= 80:
            adjacent += (i + 2,)
        for j in adjacent:
            if j < 0 or j >= len(blocks) or j in selected or blocks[j].chapter != blocks[i].chapter:
                continue
            cost = len(blocks[j].text) + 32
            if cost <= remaining:
                selected[j] = None
                remaining -= cost
    return [blocks[i] for i in selected]
