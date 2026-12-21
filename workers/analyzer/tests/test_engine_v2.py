import json
from unittest.mock import patch

import pytest

from mystery_atlas_analyzer.contracts import (
    AnalysisCheckpoint,
    BookInput,
    CaseFact,
    CaseFile,
    ChapterAnalysis,
    ClaimAuditDecision,
    ClaimAuditResult,
    ClaimFinding,
    ReconciliationResult,
    ReviewDecision,
    ReviewResult,
    SourceChapter,
    SourceCitation,
)
from mystery_atlas_analyzer.deepseek import options, usage_record
from mystery_atlas_analyzer.investigation import investigate, windows
from mystery_atlas_analyzer.model_adapters import (
    ModelOutputTruncatedError,
    StaticModelAdapter,
    _read_stream_content,
)
from mystery_atlas_analyzer.pipeline import (
    PipelineConfig,
    _analyze_source_chapter,
    _apply_claim_audit,
    _book_claim_id,
    _verify_citation,
)


def source():
    return BookInput(
        work_id="w",
        edition_id="e",
        title="纸条",
        author="作者",
        chapters=[
            SourceChapter(number=1, title="开端", text="她拾起蓝色纸条。"),
            SourceChapter(number=2, title="尾声", text="纸条上有完整的指纹。"),
        ],
    )


def test_model_options_and_prices():
    for model in ("deepseek-flash", "deepseek-v4-pro"):
        assert options(model, "segment_analysis", 0.1)["thinking"]["type"] == "disabled"
        assert options(model, "chapter_interpretation", 0.1)["reasoning_effort"] == "low"
        for task in ("case_audit", "book_claim_merge", "case_reread", "book_claim_audit"):
            opts = options(model, task, 0)
            assert opts["reasoning_effort"] == "high" and "temperature" not in opts
    record = usage_record(
        "https://api.deepseek.com",
        "analysis",
        "deepseek-flash",
        "high",
        {"prompt_tokens": 1000000, "completion_tokens": 0},
        40,
        0,
    )
    assert record["estimated_cny"] == 1
    assert (
        usage_record("https://example.org", "test", "deepseek-flash", "high", {}, 3, 0)[
            "estimated_cny"
        ]
        is None
    )


def test_reasoning_does_not_time_out_or_leak(monkeypatch):
    t = [0]
    monkeypatch.setattr("mystery_atlas_analyzer.model_adapters.time.monotonic", lambda: t[0])

    def response():
        for now in range(0, 400, 20):
            t[0] = now
            yield b'data: {"choices":[{"delta":{"reasoning_content":"internal"}}]}\n'
            yield b"\n"
        yield b'data: {"choices":[{"delta":{"content":"{}"}}]}\n'
        yield b"\n"
        yield b"data: [DONE]\n"
        yield b"\n"

    result = _read_stream_content(response())
    assert json.loads(result.content) == {}
    assert "internal" not in repr(result)


def test_case_windows_and_resume():
    book = source()
    assert "".join(p["text"] for group in windows(book, 4) for p in group) == "".join(
        c.text for c in book.chapters
    )
    case = CaseFact(
        title="纸条",
        kind="clue",
        detail="蓝色",
        status="confirmed",
        citations=[SourceCitation(chapter=1, excerpt="蓝色纸条")],
    )
    fake = case.model_copy(
        update={"citations": [SourceCitation(chapter=1, excerpt="假引文", verified=True)]}
    )
    adapter = StaticModelAdapter(
        {
            "case_reread": CaseFile(facts=[case, fake, case]),
            "case_recheck": ReviewResult(
                decisions=[ReviewDecision(claim_id="1", verdict="unsupported", note="没有佐证")]
            ),
            "case_audit": ClaimAuditResult(
                decisions=[ClaimAuditDecision(claim_id="1", verdict="unsupported")]
            ),
        }
    )
    cp = AnalysisCheckpoint()

    def save(**kw):
        for k, v in kw.items():
            setattr(cp, k, v)

    for _ in range(2):
        facts, _ = investigate(
            book,
            adapter,
            PipelineConfig("deepseek-flash"),
            cp,
            save,
            _verify_citation,
            ReconciliationResult(),
        )
        assert len(facts) == 1 and facts[0].status == "uncertain"
        assert facts[0].citations[0].verified
    assert adapter.calls == ["case_reread", "case_audit", "case_recheck"]


def test_split_truncated_segment_and_restore():
    book = source()
    ch = book.chapters[0].model_copy(update={"text": "abcdef" * 1000})
    c = ChapterAnalysis(chapter_number=1, chapter_title="x", summary="s")
    saved = []
    with (
        patch("mystery_atlas_analyzer.pipeline._synthesize_chapter", return_value=c),
        patch.object(
            StaticModelAdapter,
            "generate",
            side_effect=[ModelOutputTruncatedError("too long"), c, c],
        ) as generate,
    ):
        for _ in range(2):
            _analyze_source_chapter(
                book,
                ch,
                StaticModelAdapter({}),
                PipelineConfig("deepseek-flash"),
                work_checkpoint=saved[-1] if saved else None,
                on_work_checkpoint=lambda cp, _: saved.append(cp),
            )
        assert generate.call_count == 3
    assert len(saved[-1].segments) == 2 and len(saved[-1].segment_splits) == 1


@pytest.mark.parametrize(
    "first,second", [("unsupported", "supported"), ("supported", "unsupported")]
)
def test_strictest_decision_wins(first, second):
    c = ClaimFinding(statement="x", kind="analysis_inference", introduced_chapter=1)
    audit = ClaimAuditResult(
        decisions=[
            ClaimAuditDecision(claim_id=_book_claim_id(c), verdict=v) for v in (first, second)
        ]
    )
    result = _apply_claim_audit([c], audit)
    assert not result.final_claims and result.unsupported_claims == ["x"]


@pytest.mark.parametrize("excerpt, restored", [("完整的指纹", True), ("不存在的指纹", False)])
def test_recheck_requires_a_real_quote_and_never_silently_confirms(excerpt, restored):
    ref = SourceCitation(chapter=1, excerpt="蓝色纸条")
    clue = CaseFact(kind="clue", title="纸条", detail="蓝色", citations=[ref], status="confirmed")
    resolution = CaseFact(
        kind="truth",
        title="指纹",
        detail="待核",
        citations=[ref],
        premises=["纸条"],
        status="confirmed",
    )
    adapter = StaticModelAdapter(
        {
            "case_reread": CaseFile(facts=[clue, resolution]),
            "case_audit": ClaimAuditResult(
                decisions=[
                    ClaimAuditDecision(claim_id="0", verdict="unsupported"),
                    ClaimAuditDecision(claim_id="1", verdict="supported"),
                ]
            ),
            "case_recheck": ReviewResult(
                decisions=[
                    ReviewDecision(
                        claim_id="0",
                        verdict="supported",
                        note="需要保留复核分歧",
                        citations=[SourceCitation(chapter=2, excerpt=excerpt, verified=True)],
                    )
                ]
            ),
        }
    )
    facts, _ = investigate(
        source(),
        adapter,
        PipelineConfig("deepseek-flash"),
        AnalysisCheckpoint(),
        lambda **_: None,
        _verify_citation,
        ReconciliationResult(),
    )
    if restored:
        assert len(facts) == 2 and facts[0].status == "uncertain"
        assert facts[0].review_note and facts[0].citations[0].chapter == 2
    else:
        assert len(facts) == 1 and facts[0].status == "uncertain"
        assert not facts[0].premises
