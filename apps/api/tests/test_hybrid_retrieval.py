import time
from datetime import datetime
from types import SimpleNamespace

import numpy as np
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from mystery_atlas_api import assistant_usage as usage
from mystery_atlas_api import hybrid
from mystery_atlas_api import retrieval_index as index
from mystery_atlas_api.assistant_context import Passage
from mystery_atlas_api.config import get_settings
from mystery_atlas_api.local_models import groups
from mystery_atlas_api.models import BookImport
from mystery_atlas_api.reader_budget import fit


@pytest.fixture
def corpus(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path}/search.db")
    index.metadata.create_all(engine)
    monkeypatch.setattr(hybrid, "storage", lambda: engine)
    monkeypatch.setattr(index, "storage", lambda: engine)
    monkeypatch.setattr(get_settings(), "retrieval_redis", False)

    class Local:
        def __init__(self, name):
            self.name = name
            self.tokenizer = self

        def encode_batch(self, texts):
            return [SimpleNamespace(attention_mask=[1] * len(text)) for text in texts]

        def encode(self, texts, batch=12):
            if self.name == "reranker":
                assert all("绝密" not in t[1] for t in texts)
                return np.ones((len(texts), 1))
            vectors = np.zeros((len(texts), 1024), dtype=np.float32)
            vectors[:, 0] = 1
            return vectors

    monkeypatch.setattr(index, "encoder", Local)
    monkeypatch.setattr(hybrid, "encoder", Local)
    monkeypatch.setattr(hybrid, "rerank_enabled", lambda: True)

    def book(key):
        return BookImport(
            id=key,
            edition_id=key,
            work_id=key,
            source_format="txt",
            content_hash=key,
            chapters=[
                {"number": 1, "text": "第一天 绿伞和雨衣。"},
                {"number": 2, "text": "绝密线索 绿伞钥匙。"},
            ],
        )

    with Session(engine) as db:
        yield book, db
    engine.dispose()


def test_scope_applied_to_all_paths_and_untrusted_cache(corpus, monkeypatch):
    book, _ = corpus
    b = book("one")
    a = index.build_index(b)
    other = index.build_index(book("two"))
    assert a.ready and a.size == 2 and a.key != other.key
    assert index.build_index(b).tokens == a.tokens
    s = hybrid.Search(a.key, 1, False, 1, None)
    assert set(s.fetch([0, 1])) == {0}
    assert s.match("绿伞", "钥匙", {1: ["绿伞"], 2: ["绝密"]}) == ([0], [0], [0])
    assert "绝密" not in str(s.rank("绿伞", "", {2: {"绝密"}}))
    with pytest.raises(ValueError):
        s.with_evidence([], {})
    monkeypatch.setattr(hybrid, "read_cache", lambda key: [1, 0])
    assert "绝密" not in str(s.rank("绝密", "", {}))
    assert hybrid.cache_key(a.key, 1, False) != hybrid.cache_key(a.key, 1, True)
    assert hybrid.cache_key(a.key, 1, False) != hybrid.cache_key(a.key, 2, False)
    assert hybrid.cache_key(a.key, 1, False) != hybrid.cache_key(other.key, 1, False)
    b.structure_version = "next"
    assert index.state(index.index_key(b)) is None


def test_index_failure_can_resume_without_publishing_partial_results(corpus, monkeypatch):
    book, db = corpus
    b = book("three")
    b.chapters = [{"number": i, "text": f"第{i}章 各自独立"} for i in range(1, 106)]
    base = index.encoder("bge-m3")
    old = base.encode

    def crash(texts):
        if len(texts) < 96:
            raise ValueError("interrupt")
        return old(texts)

    monkeypatch.setattr(
        index, "encoder", lambda name: SimpleNamespace(encode=crash, tokenizer=base)
    )
    with pytest.raises(ValueError):
        index.build_index(b)
    status = index.state(index.index_key(b))
    assert status.done == 96 and not status.ready
    monkeypatch.setattr(index, "encoder", lambda name: base)
    assert index.build_index(b).ready
    assert len(db.scalars(select(index.chunks.c.seq)).all()) == 105


def test_bm25_fusion_and_groups():
    assert list(index.words("Dantès 红雨伞")) == ["dantes", "红雨", "雨伞"]
    assert hybrid.bm25([(0, 5, {"伞": 1}), (1, 5, {"伞": 3})], 2, 5, {"伞"}) == [1, 0]
    assert hybrid.fuse([1, 2], [2, 3], [2, 4])[0] == 2
    assert len(list(groups([Passage(1, 1, "x"), Passage(2, 1, "x")]))) == 2


def test_budgets_and_whole_citations():
    assert (
        usage.plan("他是谁", False)[1]
        < usage.plan("二者关系", False)[1]
        < usage.plan("请梳理线索", False)[1]
    )
    assert usage.plan("他是谁", True)[1] < usage.plan("完整复盘", True)[1]
    rows = [Passage(1, n, "abc" * 110) for n in range(150)]
    history = [{"question": "?" * 200, "answer": "答" * 800} for _ in range(6)]
    packed = fit("疑点", history, 1, "prompt", 2100, rows)
    assert packed["sources"] and usage.count(packed) + usage.count("prompt") + 24 <= 2100
    assert all(p["text"] == "abc" * 110 for p in packed["sources"].values())
    assert len(packed["history"]) < 6


def test_tariff_cache_budget_and_unreported_usage(monkeypatch):
    settings = get_settings().model_copy(
        update={"ai_base_url": "https://api.deepseek.com", "reader_prices": {}}
    )
    peak = datetime.fromisoformat("2026-12-23T10:30:00+08:00").timestamp()
    assert usage.price(settings, "deepseek-flash", peak, 1000, 200, 10) == (168800, "高峰")
    assert usage.price(settings, "deepseek-flash", peak + 13 * 3600, 1000, 200, 10) == (
        84400,
        "空闲",
    )
    holiday = datetime.fromisoformat("2026-10-01T10:30:00+08:00").timestamp()
    assert usage.price(settings, "deepseek-flash", holiday, 1000, 200, 10) == (84400, "空闲")
    assert usage.price(settings, "other", peak, 1000, 0, 10)[0] is None
    m = usage.Meter("检索", 100, 150)
    cap = m.reserve(100, 80)
    assert cap == 50
    with pytest.raises(usage.BudgetExceeded):
        m.reserve(1, 1)
    m.finish(
        settings,
        "deepseek-flash",
        "核验",
        time.time(),
        100,
        cap,
        "abc",
        {"prompt_tokens": 40, "completion_tokens": 12, "prompt_cache_hit_tokens": 999},
        True,
    )
    assert m.remaining == 98 and m.calls[0]["cached_tokens"] == 40 and m.calls[0]["measured"]
    cap = m.reserve(40, 50)
    m.finish(settings, "other", "核验", time.time(), 40, cap, "abc", {}, False)
    assert m.calls[-1]["cost_units"] is None and not m.calls[-1]["measured"]


def test_quantity_retrieval_preserves_sum_even_away_from_first_name():
    from collections import Counter

    material = [Passage(1, i, f"The clerk spent {i} francs at the shop.") for i in range(18)]
    total = Passage(
        3, 10, "Another ten thousand francs plus fifteen thousand make twenty-five thousand."
    )
    material.append(total)
    result = hybrid.number_evidence(
        material, "一共多少法郎", "How many francs did he pay the clerk?", Counter({1: 1, 3: 4})
    )
    assert result[0] == total


def test_multiple_overlapping_reservations_and_unpriced_failed_requests():
    settings = get_settings().model_copy(update={"ai_base_url": "https://api.deepseek.com"})
    m = usage.Meter("test", 100, 500)
    main = m.reserve(110, 170)
    nested = m.reserve(90, 200)
    assert nested == 130
    m.finish(settings, "deepseek-flash", "核对", time.time(), 90, nested, "", {}, False)
    assert m.calls[0]["cost_units"] is None
    m.finish(
        settings,
        "deepseek-flash",
        "回答",
        time.time(),
        110,
        main,
        "ok",
        {"prompt_tokens": 100, "completion_tokens": 20},
        True,
    )
    assert m.remaining == 290 and m.outstanding == 0


def test_remote_retrieval_api_embeddings_rerank_and_fallbacks(tmp_path, monkeypatch):
    import httpx

    from mystery_atlas_api import local_models as lm

    settings = get_settings()
    monkeypatch.setattr(settings, "retrieval_provider", "api")
    monkeypatch.setattr(settings, "retrieval_base_url", "")
    monkeypatch.setattr(settings, "retrieval_embedding_url", "")
    monkeypatch.setattr(settings, "retrieval_rerank_url", "")
    monkeypatch.setattr(settings, "retrieval_api_key", "")
    monkeypatch.setattr(settings, "ai_api_key", "")
    monkeypatch.setattr(settings, "retrieval_redis", False)
    assert not lm.installed()

    monkeypatch.setattr(settings, "retrieval_base_url", "https://api.example.test/v1")
    monkeypatch.setattr(settings, "retrieval_api_key", "test-key")
    monkeypatch.setattr(settings, "retrieval_embedding_model", "BAAI/bge-m3")
    monkeypatch.setattr(settings, "retrieval_rerank_model", "BAAI/bge-reranker-v2-m3")
    monkeypatch.setattr(settings, "retrieval_batch_size", 2)
    assert lm.installed() and lm.rerank_enabled()

    calls = []

    def fake_post(self, url, json=None, **kwargs):
        calls.append((url, json))
        req = httpx.Request("POST", url)
        if url.endswith("/embeddings"):
            items = json["input"]
            data = []
            # Return reversed order to verify index alignment and L2 normalization.
            for idx in reversed(range(len(items))):
                vec = [0.0] * lm.DIMENSION
                vec[0] = 3.0 if "怀表" in items[idx] else 0.0
                vec[1] = 4.0 if "怀表" in items[idx] else 2.0
                data.append({"index": idx, "embedding": vec})
            return httpx.Response(
                200,
                request=req,
                json={"data": data, "usage": {"prompt_tokens": 11 * len(items)}},
            )
        if url.endswith("/rerank"):
            docs = json["documents"]
            results = [
                {"index": idx, "relevance_score": 0.95 if "怀表" in doc else 0.1}
                for idx, doc in enumerate(docs)
            ]
            return httpx.Response(200, request=req, json={"results": results})
        raise AssertionError(f"unexpected url: {url}")

    monkeypatch.setattr(httpx.Client, "post", fake_post)

    engine = create_engine(f"sqlite:///{tmp_path}/api_search.db")
    index.metadata.create_all(engine)
    monkeypatch.setattr(hybrid, "storage", lambda: engine)
    monkeypatch.setattr(index, "storage", lambda: engine)

    book = BookImport(
        id="api-book",
        edition_id="api-ed",
        work_id="api-work",
        source_format="txt",
        content_hash="api-hash",
        chapters=[
            {"number": 1, "text": "第一章 书房里只有一杯凉茶。"},
            {"number": 2, "text": "第二章 墙角掉着一块停在三点的怀表。"},
            {"number": 3, "text": "第三章 窗外下起了大雨。"},
        ],
    )
    key_bge = index.index_key(book)
    monkeypatch.setattr(settings, "retrieval_embedding_model", "other/embed")
    assert index.index_key(book) != key_bge
    monkeypatch.setattr(settings, "retrieval_embedding_model", "BAAI/bge-m3")

    status = index.build_index(book)
    assert status.ready and status.size == 3 and status.tokens == 33
    # 3 chunks with batch_size=2 requires 2 embedding API requests.
    assert sum(1 for url, _ in calls if url.endswith("/embeddings")) == 2

    search = hybrid.Search(status.key, 3, False, 3, None)
    ranked = search.rank("停住的怀表在哪里", "", {})
    assert ranked and "怀表" in ranked[0].text
    assert any(url.endswith("/rerank") for url, _ in calls)

    # Disabling rerank model skips /rerank cleanly.
    rerank_count = sum(1 for url, _ in calls if url.endswith("/rerank"))
    monkeypatch.setattr(settings, "retrieval_rerank_model", "")
    assert not lm.rerank_enabled()
    ranked_no_rerank = search.rank("停住的怀表", "", {})
    assert ranked_no_rerank and sum(1 for url, _ in calls if url.endswith("/rerank")) == rerank_count

    # Transient API errors degrade gracefully instead of crashing queries.
    monkeypatch.setattr(settings, "retrieval_rerank_model", "BAAI/bge-reranker-v2-m3")
    monkeypatch.setattr(
        httpx.Client,
        "post",
        lambda self, url, json=None, **kw: (_ for _ in ()).throw(httpx.ConnectError("down")),
    )
    degraded = search.rank("怀表", "怀表", {})
    assert degraded and any("怀表" in p.text for p in degraded)
    engine.dispose()

