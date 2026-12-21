import hashlib
import re
import threading
import time

import pytest

from mystery_atlas_analyzer import contracts
from mystery_atlas_analyzer.contracts import (
    AnalysisCheckpoint,
    BookInput,
    CaseFact,
    CaseFile,
    ChapterAnalysis,
    ClaimAuditDecision,
    ClaimAuditResult,
    ClaimFinding,
    EvidenceFinding,
    PartSynthesis,
    PersonFinding,
    SourceChapter,
    SourceCitation,
)
from mystery_atlas_analyzer.investigation import reread
from mystery_atlas_analyzer.model_adapters import ModelResponseError
from mystery_atlas_analyzer.pipeline import PipelineConfig, _verify_citation, analyze_book

SENTENCE = "她拾起蓝色纸条。"


def long_book(chapters=3, chars=100_000):
    return BookInput(
        work_id="w",
        edition_id="e",
        title="长篇",
        author="作者",
        chapters=[
            SourceChapter(number=n, title=f"第{n}章", text=SENTENCE * (chars // len(SENTENCE)))
            for n in range(1, chapters + 1)
        ],
    )


def case_fact(chapter=1, title="纸条"):
    return CaseFact(
        title=title,
        kind="clue",
        detail="蓝色纸条",
        status="confirmed",
        citations=[SourceCitation(chapter=chapter, excerpt="蓝色纸条")],
    )


class RereadAdapter:
    def __init__(self, delay=0.05):
        self.lock = threading.Lock()
        self.delay = delay
        self.prompts = []
        self.active = 0
        self.max_active = 0

    def generate(self, *, task, system, prompt, response_model, model, temperature=0.1):
        del system, response_model, model, temperature
        assert task == "case_reread"
        with self.lock:
            self.prompts.append(prompt)
            self.active += 1
            self.max_active = max(self.max_active, self.active)
        time.sleep(self.delay)
        with self.lock:
            self.active -= 1
        return CaseFile(facts=[case_fact(title=hashlib.sha256(prompt.encode()).hexdigest()[:8])])


def run_reread(max_concurrency):
    adapter = RereadAdapter()
    checkpoint = AnalysisCheckpoint()
    saved = {}
    steps = []

    def save(**updates):
        saved.update(updates)

    facts = reread(
        long_book(),
        adapter,
        PipelineConfig("deepseek-flash", max_concurrency=max_concurrency),
        checkpoint,
        save,
        _verify_citation,
        names=["林"],
        on_step=lambda done, total: steps.append((done, total)),
    )
    return adapter, facts, saved, steps


def test_parallel_reread_sends_the_same_prompts_as_serial_and_runs_windows_together():
    serial, serial_facts, serial_saved, serial_steps = run_reread(1)
    parallel, parallel_facts, parallel_saved, parallel_steps = run_reread(4)

    # 3 source windows + 2 merge levels, identical prompts and checkpoint keys either way.
    assert len(serial.prompts) == len(parallel.prompts) == 5
    assert sorted(serial.prompts) == sorted(parallel.prompts)
    assert set(serial_saved["case_batches"]) == set(parallel_saved["case_batches"])
    assert [f.model_dump() for f in serial_facts] == [f.model_dump() for f in parallel_facts]
    assert serial.max_active == 1
    assert parallel.max_active >= 2
    assert serial_steps[-1] == parallel_steps[-1] == (5, 5)


def test_reread_resumes_entirely_from_checkpoint_without_model_calls():
    _, facts, saved, _ = run_reread(4)
    adapter = RereadAdapter()
    resumed = reread(
        long_book(),
        adapter,
        PipelineConfig("deepseek-flash", max_concurrency=4),
        AnalysisCheckpoint(case_batches=saved["case_batches"]),
        lambda **_: None,
        _verify_citation,
        names=["林"],
    )
    assert adapter.prompts == []
    assert [f.model_dump() for f in resumed] == [f.model_dump() for f in facts]


EXCERPT_ONE = "她拾起蓝色纸条。"
EXCERPT_TWO = "纸条上有完整的指纹。"


def small_book():
    return BookInput(
        work_id="w",
        edition_id="e",
        title="纸条",
        author="作者",
        chapters=[
            SourceChapter(number=1, title="开端", text=f"清晨。{EXCERPT_ONE}无人说话。"),
            SourceChapter(number=2, title="尾声", text=f"傍晚，{EXCERPT_TWO}案件结束。"),
        ],
    )


class OverlapAdapter:
    """Holds the whole-book claim audit until the case reread has started."""

    def __init__(self, fail_parts=False):
        self.lock = threading.Lock()
        self.calls = []
        self.reread_started = threading.Event()
        self.release_reread = threading.Event()
        self.overlapped = False
        self.fail_parts = fail_parts

    def generate(self, *, task, system, prompt, response_model, model, temperature=0.1):
        del system, response_model, model, temperature
        with self.lock:
            self.calls.append(task)
        if task == "segment_analysis":
            number = int(re.search(r"Chapter: (\d+) -", prompt).group(1))
            excerpt = EXCERPT_ONE if number == 1 else EXCERPT_TWO
            return ChapterAnalysis(
                chapter_number=number,
                chapter_title=f"第{number}章",
                summary="摘要",
                people=[PersonFinding(name="林", first_chapter=number)],
                evidence=[
                    EvidenceFinding(
                        title="纸条",
                        summary="纸条",
                        citation=SourceCitation(chapter=number, excerpt=excerpt),
                    )
                ],
            )
        if task == "case_reread":
            self.reread_started.set()
            if self.fail_parts:
                self.release_reread.wait(timeout=5)
            return CaseFile(facts=[case_fact()])
        if task == "part_synthesis":
            if self.fail_parts:
                self.reread_started.wait(timeout=5)
                raise ModelResponseError("part synthesis failed")
            return PartSynthesis(
                chapter_numbers=[1, 2],
                summary="纸条与指纹",
                claims=[
                    ClaimFinding(
                        statement="纸条上有指纹",
                        kind="author_explicit",
                        status="confirmed",
                        introduced_chapter=2,
                        citations=[SourceCitation(chapter=2, excerpt=EXCERPT_TWO)],
                    )
                ],
            )
        if task == "book_claim_merge":
            return contracts.ClaimMergeResult()
        if task.startswith("book_editorial"):
            return contracts.BookEditorial(overview="概览")
        if task == "book_claim_audit":
            self.overlapped = self.reread_started.wait(timeout=5)
            return ClaimAuditResult()
        if task == "case_audit":
            return ClaimAuditResult(
                decisions=[ClaimAuditDecision(claim_id="0", verdict="supported")]
            )
        if task == "clue_extraction":
            return contracts.ClueExtractionResult()
        raise AssertionError(f"unexpected task: {task}")


def test_case_reread_overlaps_book_synthesis_and_late_progress_keeps_moving():
    adapter = OverlapAdapter()
    progress = []
    report = analyze_book(
        small_book(),
        adapter,
        PipelineConfig("deepseek-flash", max_concurrency=2),
        on_progress=progress.append,
    )
    assert adapter.overlapped
    assert adapter.calls.index("case_reread") < adapter.calls.index("book_claim_audit")
    assert report.investigation and report.investigation[0].title == "纸条"
    late = [item.progress for item in progress[[p.progress for p in progress].index(92):]]
    assert late == sorted(late)
    assert 93 in late and late[-1] >= 95


def test_serial_config_keeps_the_original_call_order():
    adapter = OverlapAdapter()
    adapter.reread_started.set()  # never block the serial path
    analyze_book(small_book(), adapter, PipelineConfig("deepseek-flash", max_concurrency=1))
    assert adapter.calls.index("book_claim_audit") < adapter.calls.index("case_reread")


def test_failed_synthesis_stops_the_background_reread_from_writing_checkpoints():
    adapter = OverlapAdapter(fail_parts=True)
    saved = []
    with pytest.raises(ModelResponseError):
        analyze_book(
            small_book(),
            adapter,
            PipelineConfig("deepseek-flash", max_concurrency=2),
            on_checkpoint=saved.append,
        )
    count = len(saved)
    adapter.release_reread.set()
    time.sleep(0.3)
    assert len(saved) == count
    assert not any(item.case_batches for item in saved)
