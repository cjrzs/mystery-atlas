"""Options and per-call estimates for the public DeepSeek API."""

from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlsplit


def options(model: str, task: str, temperature: float) -> dict[str, Any]:
    name = model.casefold()
    if name.startswith("kimi-k3"):
        return {"reasoning_effort": "low"}
    if name != "deepseek-flash" and not name.startswith("deepseek-v4"):
        return {"temperature": temperature}
    if task.startswith(("book_", "case_")) or task == "part_synthesis":
        effort = "high"
    elif task.startswith(("chapter_", "clue_")):
        effort = "low"
    else:
        return {"thinking": {"type": "disabled"}, "temperature": temperature}
    return {"thinking": {"type": "enabled"}, "reasoning_effort": effort}


def usage_record(base_url, task, model, thinking, usage, elapsed_ms, started):
    def count(key):
        value = usage.get(key)
        return value if type(value) is int and value >= 0 else None

    prompt, output = count("prompt_tokens"), count("completion_tokens")
    cached = min(count("prompt_cache_hit_tokens") or 0, prompt or 0)
    prices = {"deepseek-flash": (0.02, 1, 4), "deepseek-v4-pro": (0.15, 4.5, 13.5)}
    price = prices.get(model) if urlsplit(base_url).hostname == "api.deepseek.com" else None
    estimated = None
    local = datetime.fromtimestamp(started, timezone(timedelta(hours=8)))
    peak = local.weekday() < 5 and (9 <= local.hour < 12 or 14 <= local.hour < 18)
    if price and prompt is not None and output is not None:
        estimated = round(
            (cached * price[0] + (prompt - cached) * price[1] + output * price[2])
            * (2 if peak else 1)
            / 1_000_000,
            8,
        )
    return {
        "task": task,
        "model": model,
        "thinking": thinking,
        "elapsed_ms": elapsed_ms,
        "prompt_tokens": prompt,
        "cached_tokens": cached,
        "completion_tokens": output,
        "estimated_cny": estimated,
        "started_at": local.isoformat(),
    }
