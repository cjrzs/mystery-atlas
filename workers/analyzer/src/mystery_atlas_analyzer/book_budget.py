"""Book-level token forecasts, points quotes and internal cost measurement."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from decimal import ROUND_CEILING, Decimal
from typing import Any

from .deepseek import budget_rates
from .segments import segment_bounds

MAX_OUTPUT = 49_152
METADATA_OUTPUT = 1024
METADATA_INPUT = 35_000
OVERHEAD = 256


class BudgetError(RuntimeError):
    """Terminal for the current job, including adaptive splitting and retries."""


def rates(base_url: str, model: str) -> tuple[int, int]:
    price = budget_rates(base_url, model)
    if price is None:
        raise BudgetError("当前服务商或模型缺少人民币计价信息，无法预估费用，已停止分析。")
    return price


@dataclass(frozen=True)
class Estimate:
    chapters: int
    segments: int
    prompt_tokens: int
    completion_tokens: int
    micro_cny: int

    def summary(self) -> dict:
        prompt = self.prompt_tokens + 2 * METADATA_INPUT
        output = self.completion_tokens + 2 * METADATA_OUTPUT
        return {
            "prompt_tokens": prompt,
            "completion_tokens": output,
            "points": (prompt + 4 * output + 1999) // 2000,
        }


def estimate_book(
    texts: Iterable[str],
    *,
    base_url: str,
    reading: str,
    truth: str,
    chunk: int,
    overlap: int,
    batch: int,
) -> Estimate:
    if chunk < 1000 or not 0 <= overlap < chunk:
        raise BudgetError("分段长度或重叠范围配置无效，无法预估费用。")
    if batch < 1:
        raise BudgetError("每批章节数配置无效，无法预估费用。")
    reading_rates = rates(base_url, reading)
    review_rates = rates(base_url, truth or reading)
    inp = max(reading_rates[0], review_rates[0])
    out = max(reading_rates[1], review_rates[1])
    chapters = segments = merges = chars = 0
    for text in texts:
        if not isinstance(text, str):
            raise BudgetError("缺少章节正文，无法预估费用。")
        count = sum(1 for _ in segment_bounds(text, chunk, overlap))
        chapters += 1
        segments += count
        merges += count > 1
        chars += len(text)
    if not chapters or not chars:
        raise BudgetError("缺少章节正文，无法预估费用。")
    parts = (chapters + batch - 1) // batch
    # Eight archived runs. Allow for rereading, clues, claims and adaptive retries.
    prompt = 40_000 + 2 * chars + 9_000 * segments + 12_000 * (merges + parts)
    output = 80_000 + (7 * chars + 9) // 10 + 5_000 * segments + 16_000 * merges + 26_000 * parts
    prompt = (prompt * 115 + 99) // 100
    output = (output * 115 + 99) // 100
    metadata = metadata_reserve(reading_rates)
    return Estimate(chapters, segments, prompt, output, prompt * inp + output * out + metadata)


def metadata_reserve(price: tuple[int, int]) -> int:
    return 2 * (METADATA_INPUT * price[0] + METADATA_OUTPUT * price[1])


def recorded_cost(record: dict[str, Any]) -> int | None:
    if not isinstance(record, dict) or record.get("prompt_tokens") == 0:
        return None
    value = record.get("estimated_cny")
    if type(value) not in (int, float) or not 0 <= value <= 1_000_000:
        return None
    return int((Decimal(str(value)) * 1_000_000).to_integral_value(rounding=ROUND_CEILING))
