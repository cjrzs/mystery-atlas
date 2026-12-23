"""Per-request budgets and inference accounting. Monetary unit in storage is 10^-8 CNY."""

import json
import re
import time
from contextvars import ContextVar
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from urllib.parse import urlsplit

from chinese_calendar import is_holiday
from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session

from .local_models import model_dir
from .models import AssistantUsage as Usage
from .models import BookImport, PrivateLibraryBook

SCALE = 100_000_000
RATES = {
    "deepseek-flash": (2, 100, 400),
    "deepseek-v4-flash": (2, 100, 400),
    "deepseek-v4-pro": (15, 450, 1350),
}


@lru_cache(maxsize=1)
def tokenizer():
    path = model_dir("deepseek") / "tokenizer.json"
    if not path.is_file():
        return None
    try:
        from tokenizers import Tokenizer
    except ImportError:
        return None
    model = Tokenizer.from_file(str(path))
    model.no_truncation()
    model.no_padding()
    return model


def count(value):
    s = (
        value
        if isinstance(value, str)
        else json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    )
    model = tokenizer()
    if model:
        return len(model.encode(s, add_special_tokens=False).ids)
    # Without tokenizer assets, conservatively approximate Chinese/Latin text
    # without treating every byte of a CJK character as an independent token.
    return (len(s.encode("utf-8")) + 1) // 2


def plan(question, truth):
    if truth and re.search(
        r"复盘|全案|全过程|完整|全书|从头到尾|reconstruct|review", question, re.IGNORECASE
    ):
        return "全书复盘", 22000, 65000
    if truth:
        return "真相追问", 5600, 16000
    if re.search(
        r"一共|总共|共计|累计|总额|合计|\b(?:total|sum|altogether|combined)\b",
        question,
        re.IGNORECASE,
    ):
        return "数量核对", 3400, 10500
    if re.search(
        r"跨章|时间线|先后|矛盾|对比|汇总|梳理|推理|经过|所有|哪些|线索|梳理|compare|timeline",
        question,
        re.IGNORECASE,
    ):
        return "综合分析", 6500, 18000
    if re.search(r"关系|为什么|如何|怎样|动机|原因|why|how", question, re.IGNORECASE):
        return "关系与原因", 3400, 10500
    return "事实查询", 2100, 7800


def price(settings, model, started, inputs, cached, outputs):
    custom = settings.reader_prices.get(model)
    if custom is not None:
        rates = tuple(round(x * 100) for x in custom)
        return sum(
            v * r for v, r in zip((cached, inputs - cached, outputs), rates, strict=True)
        ), "自定义"
    if urlsplit(settings.ai_base_url).hostname != "api.deepseek.com" or model not in RATES:
        return None, "未配置"
    d = datetime.fromtimestamp(started, timezone(timedelta(hours=8)))
    try:
        holiday = is_holiday(d.date())
    except NotImplementedError:
        holiday = False
    peak = d.weekday() < 5 and not holiday and (9 <= d.hour < 12 or 14 <= d.hour < 18)
    total = sum(
        v * r for v, r in zip((cached, inputs - cached, outputs), RATES[model], strict=True)
    )
    return total * (2 if peak else 1), "高峰" if peak else "空闲"


class BudgetExceeded(ValueError):
    pass


@dataclass
class Meter:
    intent: str
    input_limit: int
    total_limit: int
    started: float = field(default_factory=time.monotonic)
    calls: list = field(default_factory=list)
    retrieval: dict = field(default_factory=dict)
    outstanding: int = 0

    @property
    def remaining(self):
        return (
            self.total_limit
            - self.outstanding
            - sum(c["prompt_tokens"] + c["completion_tokens"] for c in self.calls)
        )

    def reserve(self, inputs, limit):
        limit = min(limit, self.remaining - inputs)
        if limit < 32:
            raise BudgetExceeded("request token budget exhausted")
        self.outstanding += inputs + limit
        return limit

    def finish(self, settings, model, stage, started, inputs, limit, output, usage, completed):
        self.outstanding -= inputs + limit

        def valid(x):
            return type(x) is int and x >= 0

        pin = usage.get("prompt_tokens")
        pout = usage.get("completion_tokens")
        measured = valid(pin) and valid(pout)
        if not valid(pin):
            pin = inputs
        if not valid(pout):
            pout = count(output)
        details = usage.get("prompt_tokens_details")
        cache = usage.get("prompt_cache_hit_tokens")
        if not valid(cache) and isinstance(details, dict):
            cache = details.get("cached_tokens")
        cached = min(pin, cache if valid(cache) else 0)
        units, tariff = price(settings, model, started, pin, cached, pout)
        # A transport failure before a response has no confirmed billing information.
        if not completed and not measured:
            units = None
        self.calls.append(
            {
                "stage": stage,
                "model": model,
                "prompt_tokens": pin,
                "cached_tokens": cached,
                "completion_tokens": pout,
                "measured": measured,
                "completed": completed,
                "tariff": tariff,
                "elapsed_ms": round(1000 * (time.time() - started)),
                "cost_units": units,
            }
        )

    def record(self, reading, status, thread=None, turn=None):
        unknown = any(c["cost_units"] is None for c in self.calls)

        def total(k):
            return sum(c[k] for c in self.calls)

        return Usage(
            reader=reading.reader,
            import_id=reading.book.id,
            structure_version=reading.book.structure_version or "",
            through_chapter=reading.ceiling,
            truth_mode=reading.truth_mode,
            conversation_id=thread,
            turn_id=turn,
            status=status,
            prompt_tokens=total("prompt_tokens"),
            completion_tokens=total("completion_tokens"),
            cached_tokens=total("cached_tokens"),
            estimated=not all(c["measured"] for c in self.calls),
            cost_units=None if unknown else total("cost_units"),
            elapsed_ms=round((time.monotonic() - self.started) * 1000),
            calls=self.calls,
            retrieval={
                **self.retrieval,
                "intent": self.intent,
                "input_limit": self.input_limit,
                "total_limit": self.total_limit,
            },
        )


active_meter: ContextVar[Meter | None] = ContextVar("active_reader_meter", default=None)


def usage_view(row):
    return {
        "prompt_tokens": row.prompt_tokens,
        "completion_tokens": row.completion_tokens,
        "cached_tokens": row.cached_tokens,
        "estimated": row.estimated,
        "elapsed_ms": row.elapsed_ms,
        "estimated_cny": row.cost_units / SCALE if row.cost_units is not None else None,
        "calls": row.calls,
        "retrieval": row.retrieval,
    }


def scope_filter(reading):
    return (
        Usage.reader == reading.reader,
        Usage.import_id == reading.book.id,
        Usage.structure_version == (reading.book.structure_version or ""),
        Usage.through_chapter <= reading.ceiling,
        Usage.truth_mode.in_([False, True] if reading.truth_mode else [False]),
    )


def summary(db, reading, thread=None, *, account=False):
    scope = and_(*scope_filter(reading))
    if account:
        # Include only ordinary visible totals for other editions. Never expose their titles.
        allowed = select(BookImport.id).where(
            BookImport.id == Usage.import_id,
            func.coalesce(BookImport.structure_version, "") == Usage.structure_version,
        )
        if reading.user_id:
            allowed = allowed.join(
                PrivateLibraryBook, PrivateLibraryBook.edition_id == BookImport.edition_id
            ).where(
                PrivateLibraryBook.user_id == reading.user_id,
                Usage.through_chapter <= PrivateLibraryBook.current_chapter,
            )
        else:
            allowed = allowed.where(BookImport.visibility == "public", Usage.through_chapter == 1)
        scope = scope | and_(
            Usage.reader == reading.reader,
            Usage.import_id != reading.book.id,
            Usage.truth_mode.is_(False),
            allowed.exists(),
        )

    q = select(
        func.count(),
        func.sum(Usage.prompt_tokens),
        func.sum(Usage.completion_tokens),
        func.sum(Usage.cached_tokens),
        func.sum(Usage.cost_units),
        func.count(Usage.cost_units),
        func.count().filter(Usage.estimated),
        func.count().filter(Usage.status != "completed"),
        func.sum(Usage.elapsed_ms),
    ).where(scope)
    if thread:
        q = q.where(Usage.conversation_id == thread)
    n, p, o, c, m, known, est, fail, ms = db.execute(q).one()
    return {
        "requests": n,
        "prompt_tokens": p or 0,
        "completion_tokens": o or 0,
        "cached_tokens": c or 0,
        "estimated_cny": float(m or 0) / SCALE,
        "unpriced": n - known,
        "estimated_requests": est,
        "unfinished": fail,
        "elapsed_ms": ms or 0,
    }


def record_incomplete(bind, meter, reading, status, thread):
    with Session(bind) as db:
        db.add(meter.record(reading, status, thread))
        db.commit()
