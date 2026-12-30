import pytest

from mystery_atlas_analyzer.book_budget import (
    estimate_book,
)
from mystery_atlas_analyzer.contracts import EvidenceAudit
from mystery_atlas_analyzer.model_adapters import OpenAICompatibleAdapter

HOST = "https://opencode.ai/zen/v1"
MODEL = "deepseek-v4.1-flash"


def forecast(texts):
    return estimate_book(
        texts, base_url=HOST, reading=MODEL, truth="", chunk=12000, overlap=500, batch=6
    )


def test_points_examples_and_long_books_have_no_fixed_price_limit():
    for n, size, points in [(32, 109365, 1482), (91, 104277, 3119), (14, 81000, 904)]:
        assert (
            forecast(["字" * (size // n + (i < size % n)) for i in range(n)]).summary()["points"]
            == points
        )
    assert forecast(["字" * 3350] * 1215).summary()["points"] > 40000


def test_estimate_uses_real_boundaries_and_more_than_character_count():
    one = forecast(["文" * 12000])
    two = forecast(["文" * 12001])
    assert one.segments == 1 and two.segments == 2
    assert forecast(["文" * 8000 + "。" + "字" * 15000]).segments == 3
    assert forecast(["字" * 3000] * 4).micro_cny > one.micro_cny
    assert one.summary()["points"] < two.summary()["points"]


def test_weight_preserves_fractional_points_and_cache():
    from mystery_atlas_analyzer.points import weight

    assert (
        weight({"prompt_tokens": 100000, "cached_tokens": 100000, "completion_tokens": 0}) == 100000
    )
    assert weight({"prompt_tokens": 2000, "completion_tokens": 500}) == 200000
    assert weight({"prompt_tokens": 12, "cached_tokens": 13, "completion_tokens": 0}) is None


@pytest.mark.parametrize("finish", ["stop", "length"])
def test_stream_settles_exactly_once_even_when_truncated(monkeypatch, finish):
    import json
    from io import BytesIO

    from mystery_atlas_analyzer.model_adapters import ModelOutputTruncatedError
    from mystery_atlas_analyzer.points import Meter

    changes = []
    monkeypatch.setattr(Meter, "check", lambda self: changes.append("checked"))
    monkeypatch.setattr(Meter, "add", lambda self, r: changes.append(r["estimated_cny"]))

    def stream(request, **_):
        assert changes == ["checked"]
        assert json.loads(request.data)["max_tokens"] == 49152
        data = {
            "choices": [{"delta": {"content": "{}"}, "finish_reason": finish}],
            "usage": {"prompt_tokens": 1000, "completion_tokens": 1000},
        }
        return BytesIO(f"data: {json.dumps(data)}\n\ndata: [DONE]\n\n".encode())

    monkeypatch.setattr("mystery_atlas_analyzer.model_adapters.urlopen", stream)
    adapter = OpenAICompatibleAdapter(base_url=HOST, budget=Meter(None, "test"))
    kwargs = {
        "task": "case_audit",
        "system": "核查",
        "prompt": "正文",
        "response_model": EvidenceAudit,
        "model": MODEL,
    }
    if finish == "length":
        with pytest.raises(ModelOutputTruncatedError):
            adapter.generate(**kwargs)
    else:
        adapter.generate(**kwargs)
    assert changes == ["checked", 0.0048]
    assert len(adapter.records) == 1
