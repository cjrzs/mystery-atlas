"""Run complete public-domain mysteries against the installed analyzer."""

import argparse
import logging
import re
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from mystery_atlas_analyzer.contracts import (
    AnalysisCheckpoint,
    BookInput,
    SourceChapter,
)
from mystery_atlas_analyzer.model_adapters import OpenAICompatibleAdapter
from mystery_atlas_analyzer.pipeline import PipelineConfig, analyze_book
from mystery_atlas_analyzer.settings import AnalyzerSettings

BOOKS = {
    "league": (1661, "II. THE RED-HEADED LEAGUE", "III. A CASE OF IDENTITY"),
    "silver": (834, "I. Silver Blaze", "II. The Adventure of the Cardboard Box"),
    "morgue": (
        2147,
        "THE MURDERS IN THE RUE MORGUE",
        "THE MYSTERY OF MARIE ROGET.(*1)",
    ),
}


def load_book(root, name):
    number, start, end = BOOKS[name]
    raw = (root / f"{number}.txt").read_text(encoding="utf-8-sig")
    _, heading, text = raw.partition("\n" + start + "\n")
    text, sep, _ = text.partition("\n" + end + "\n")
    if not heading or not sep or len(text) < 25000:
        raise ValueError("Check Gutenberg edition and story boundaries")
    sections = []
    for paragraph in re.split(r"\n\s*\n", text.strip()):
        paragraph = " ".join(paragraph.split())
        if not sections or len(sections[-1]) + len(paragraph) + 2 > 11500:
            sections.append(paragraph)
        else:
            sections[-1] += "\n\n" + paragraph
    return BookInput(
        work_id=name,
        edition_id=name,
        title=start.split(". ", 1)[-1],
        author="Edgar Allan Poe" if number == 2147 else "Arthur Conan Doyle",
        language="en",
        chapters=[
            SourceChapter(number=i, title=f"Section {i}", text=t)
            for i, t in enumerate(sections, 1)
        ],
    )


def benchmark(name, args):
    book = load_book(args.root, name)
    (args.root / f"{name}.json").write_text(book.model_dump_json())
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", args.label):
        raise ValueError("Expected a simple run label")
    output = args.root / f"{args.label}-{name}.json"
    cp = output.with_suffix(".checkpoint")
    if output.exists():
        return
    s = AnalyzerSettings.from_env()
    if s.ai_base_url.rstrip("/") not in (
        "https://api.deepseek.com",
        "https://api.deepseek.com/v1",
    ):
        raise RuntimeError("Expected official DeepSeek endpoint")
    adapter = OpenAICompatibleAdapter(
        base_url=s.ai_base_url, api_key=s.ai_api_key, timeout_seconds=120, work_id=name
    )
    start = time.monotonic()

    def save(value):
        tmp = cp.with_suffix(".tmp")
        tmp.write_text(value.model_dump_json())
        tmp.replace(cp)

    result = analyze_book(
        book,
        adapter,
        PipelineConfig(
            reading_model=args.model, truth_model=args.model, max_concurrency=4
        ),
        checkpoint=AnalysisCheckpoint.model_validate_json(cp.read_text())
        if cp.exists()
        else None,
        on_checkpoint=save,
    )
    tmp = output.with_suffix(".result.tmp")
    tmp.write_text(result.model_dump_json())
    tmp.replace(output)
    print(name, round(time.monotonic() - start), result.audit, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(".test-tmp/atlas-v2"))
    parser.add_argument("--model", default="deepseek-flash")
    parser.add_argument("--label", default="flash")
    parser.add_argument("--books", nargs="+", choices=BOOKS, default=list(BOOKS))
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs = [
            pool.submit(benchmark, name, args) for name in dict.fromkeys(args.books)
        ]
        for job in jobs:
            job.result()
