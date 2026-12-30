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


# CNY per million tokens. OpenCode uses $0.12/$0.48 with a buffered conversion
# of 8 CNY/USD. Recheck the discount before changing the provider or tariff.
_OFFICIAL = {
    "deepseek-flash": (0.02, 1, 4),
    "deepseek-v4-flash": (0.02, 1, 4),
    "deepseek-v4-pro": (0.15, 4.5, 13.5),
}
_OPENCODE = {"deepseek-v4.1-flash": (0.0192, 0.96, 3.84)}


def _price(base_url: str, model: str, peak: bool):
    host = urlsplit(base_url).hostname
    if host == "opencode.ai":
        return _OPENCODE.get(model)
    if host == "api.deepseek.com" and model in _OFFICIAL:
        return tuple(value * (2 if peak else 1) for value in _OFFICIAL[model])
    return None


def budget_rates(base_url: str, model: str) -> tuple[int, int] | None:
    from math import ceil

    price = _price(base_url, model, True)
    return (ceil(price[1]), ceil(price[2])) if price else None


def usage_record(base_url, task, model, thinking, usage, elapsed_ms, started):
    def count(key):
        value = usage.get(key)
        return value if type(value) is int and value >= 0 else None

    prompt, output = count("prompt_tokens"), count("completion_tokens")
    details = usage.get("prompt_tokens_details")
    cached_raw = count("prompt_cache_hit_tokens")
    if cached_raw is None and isinstance(details, dict):
        v = details.get("cached_tokens")
        cached_raw = v if type(v) is int and v >= 0 else None
    cached = min(cached_raw or 0, prompt or 0)
    estimated = None
    local = datetime.fromtimestamp(started, timezone(timedelta(hours=8)))
    peak = local.weekday() < 5 and (9 <= local.hour < 12 or 14 <= local.hour < 18)
    price = _price(base_url, model, peak)
    if price and prompt is not None and output is not None:
        estimated = round(
            (cached * price[0] + (prompt - cached) * price[1] + output * price[2]) / 1_000_000,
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
