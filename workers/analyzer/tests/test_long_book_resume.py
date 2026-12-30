import json
from collections import Counter

import pytest

from mystery_atlas_analyzer import memory_budget, pipeline
from mystery_atlas_analyzer.contracts import (
    AnalysisCheckpoint,
    ChapterAnalysis,
    ClaimFinding,
    PartSynthesis,
    SourceChapter,
    SourceCitation,
)
from mystery_atlas_analyzer.model_adapters import ModelOutputTruncatedError, StaticModelAdapter


def test_partial_part_and_adaptive_children_are_not_sent_twice():
    chapters = [
        ChapterAnalysis(chapter_number=n, chapter_title=str(n), summary="ok") for n in range(1, 5)
    ]
    source = {n: SourceChapter(number=n, title=str(n), text="test") for n in range(1, 5)}
    parts = {}
    splits = set()
    calls = Counter()

    class Adapter:
        def generate(self, *, prompt, **kw):
            batch = json.loads(prompt.split("automatic batch\n")[-1])
            key = tuple(x["chapter_number"] for x in batch)
            calls[key] += 1
            if key == (3, 4):
                raise ModelOutputTruncatedError("split")
            if key == (4,) and calls[key] == 1:
                raise RuntimeError("interrupt")
            return PartSynthesis(chapter_numbers=[], summary=str(key))

    def run():
        return pipeline._synthesize_parts(
            Adapter(),
            pipeline.PipelineConfig("model", chapters_per_batch=2),
            chapters,
            source,
            cached_parts=parts,
            saved_splits=splits,
            on_part=lambda k, v: parts.update({k: v}),
            on_split=splits.add,
        )

    with pytest.raises(RuntimeError, match="interrupt"):
        run()
    assert len(parts) == 2 and len(splits) == 1
    assert [p.chapter_numbers for p in run()] == [[1, 2], [3], [4]]
    assert calls == {(1, 2): 1, (3, 4): 1, (3,): 1, (4,): 2}


def test_preserve_dispatched_legacy_claim_batch_and_evidence():
    citation = SourceCitation(chapter=1, excerpt="test", verified=True)
    claim = ClaimFinding(
        statement="test", kind="author_explicit", introduced_chapter=1, citations=[citation]
    )
    parts = [PartSynthesis(chapter_numbers=[1], summary="test", claims=[claim])]
    catalog = pipeline._verified_citation_catalog(parts)
    candidates = pipeline._claim_candidates(parts, catalog)
    adapter = StaticModelAdapter({})
    result = pipeline._merge_claims_adaptively(
        adapter,
        model="m",
        candidates=candidates,
        catalog=catalog,
        cached_batches={},
        preserved_batches={pipeline._claim_batch_key(candidates)},
    )
    assert result[0] == [claim] and not adapter.calls


def test_memory_backpressure_blocks_model_and_can_resume(monkeypatch):
    monkeypatch.setattr(memory_budget, "available_bytes", lambda: 1)
    with pytest.raises(MemoryError):
        memory_budget.wait_for_memory(timeout=0)
    headroom = iter([1, 500 * memory_budget.MIB])
    monkeypatch.setattr(memory_budget, "available_bytes", lambda: next(headroom))
    monkeypatch.setattr(memory_budget.time, "sleep", lambda _: None)
    memory_budget.wait_for_memory()


def test_part_cache_rejects_conflicting_numbers():
    part = PartSynthesis(chapter_numbers=[8], summary="wrong")
    chapter = ChapterAnalysis(chapter_number=1, chapter_title="a", summary="x")
    cache = AnalysisCheckpoint(part_batches={pipeline.hashlib.sha256(b"[1]").hexdigest(): part})
    with pytest.raises(ValueError, match="chapter range"):
        pipeline._synthesize_parts(
            StaticModelAdapter({}),
            pipeline.PipelineConfig("test"),
            [chapter],
            {},
            cached_parts=cache.part_batches,
        )
