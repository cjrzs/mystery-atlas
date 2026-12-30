"""Shared chapter boundaries for cost estimation and analysis."""

from collections.abc import Iterator


def segment_bounds(text: str, limit: int, overlap: int) -> Iterator[tuple[int, int]]:
    if limit < 1000:
        raise ValueError("max_chunk_chars must be at least 1000")
    if overlap < 0 or overlap >= limit:
        raise ValueError("chunk_overlap_chars must be between 0 and max_chunk_chars")
    if len(text) <= limit:
        yield 0, len(text)
        return

    start = 0
    while start < len(text):
        hard_end = min(start + limit, len(text))
        end = hard_end
        if hard_end < len(text):
            candidates = [
                text.rfind("\n", start + limit // 2, hard_end),
                text.rfind("。", start + limit // 2, hard_end),
                text.rfind(". ", start + limit // 2, hard_end),
            ]
            best = max(candidates)
            if best > start:
                end = best + 1
        yield start, end
        if end >= len(text):
            break
        start = max(end - overlap, start + 1)
