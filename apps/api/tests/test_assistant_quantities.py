import asyncio
import json
from fractions import Fraction

import pytest

from mystery_atlas_api import assistant_model as model
from mystery_atlas_api import assistant_quantities as qty
from mystery_atlas_api.assistant_context import is_overview_question
from mystery_atlas_api.assistant_usage import plan

SOURCES = {
    1: {"chapter": 1, "block": 1, "text": "每张彩纸剪成两段，按相邻两段错位拼接。"},
    2: {"chapter": 1, "block": 2, "text": "八张彩纸就拼成了九张。"},
    3: {"chapter": 2, "block": 1, "text": "后来又发现了十二张。"},
}


def pieces(**kwargs):
    return qty.Regroup.model_validate(
        {
            "kind": "regroup",
            "subject": "彩纸",
            "unit": "张",
            "items": 8,
            "per": 2,
            "size": 2,
            "groups": 9,
            "refs": [1, 2],
        }
        | kwargs
    )


def step(op, value, unit="人", result="人", why="核对出入情况"):
    return {"op": op, "value": value, "unit": unit, "result_unit": result, "why": why}


def operation(steps, **kwargs):
    return qty.Chain.model_validate(
        {
            "kind": "chain",
            "label": "出发人数",
            "start": 14,
            "unit": "人",
            "intro": "先数出发人数",
            "meaning": "这就是到达人数",
            "refs": [1],
            "steps": steps,
        }
        | kwargs
    )


def test_derive_pairs_singles_and_conserve_pieces():
    answer = "".join(qty.explain(pieces()))
    for equation in (
        "8 × 2 = 16",
        "16 ÷ 2 = 8",
        "16 − 9 = 7",
        "7 × 2 = 14",
        "16 − 14 = 2",
        "7 + 2 = 9",
        "7 × 2 + 2 = 16",
    ):
        assert equation in answer
    assert "A₁ ｜ A₂+B₁" in answer and "G₂+H₁ ｜ H₂" in answer
    assert "1 × 2" not in answer


def test_all_valid_small_partitions_round_trip():
    for n in range(1, 25):
        for per in (2, 3, 4):
            for size in (2, 3, 5):
                for merged in range(n * per // size + 1):
                    singles = n * per - merged * size
                    groups = singles + merged
                    for target, left in [(groups, None), (None, singles)]:
                        parts = qty.explain(
                            pieces(items=n, per=per, size=size, groups=target, singles=left)
                        )
                        assert f"{merged} + {singles} = {groups}" in parts[-1]
                        assert f"{merged} × {size} + {singles} = {n * per}" in parts[-1]


@pytest.mark.parametrize(
    "change",
    [
        {"groups": None},
        {"groups": 7},
        {"groups": 19},
        {"size": 3},
        {"singles": 3},
        {"groups": None, "singles": 1},
        {"per": 0},
        {"size": 1},
        {"groups": True},
        {"items": 10**12},
        {"subject": "无关=99"},
    ],
)
def test_invalid_grouping_is_not_published(change):
    with pytest.raises(ValueError):
        qty.explain(pieces(**change))


def test_counts_never_merge_different_examples_or_accept_client_hints():
    src = {
        1: {"text": "二十张票变成了二十一张。八张纸拼成九组。"},
        2: {"text": "８张纸变成了１０组。"},
    }
    hints = qty.changes(src)
    assert [(r["items"], r["groups"]) for r in hints] == [(20, 21), (8, 9), (8, 10)]
    obj = pieces(groups=None, refs=[1]).model_dump()
    obj["changes"] = [{"items": 8, "groups": 10, "source": 1}]
    parsed = qty.parse_plan(json.dumps(obj), src)
    assert qty.resolve_grouping(parsed, hints).groups == 9
    with pytest.raises(ValueError):
        qty.resolve_grouping(pieces(groups=10, refs=[1]), hints)
    with pytest.raises(ValueError):
        qty.explain(qty.resolve_grouping(pieces(groups=None), hints))


def test_net_change_conserves_roles_and_reverses_each_step():
    text = "".join(
        qty.explain(
            operation(
                [step("+", 2, why="两位新队员中途加入"), step("-", 3, why="三人离队")], expected=13
            )
        )
    )
    assert "两位新队员中途加入" in text and "三人离队" in text
    assert "14 人 + 2 人 = 16 人" in text and "16 人 − 3 人 = 13 人" in text
    assert "(13 + 3) − 2 = 14" in text


def test_exact_money_multiplication_and_equal_shares():
    text = "".join(
        qty.explain(
            operation(
                [
                    step("*", 3, "张", "元", "共买三张"),
                    step("+", "0.2", "元", "元", "加上手续费"),
                    step("/", 5, "人", "元/人", "五人平分"),
                ],
                start="0.1",
                unit="元/张",
                label="单价",
                expected="0.1",
            )
        )
    )
    assert "0.1 元/张 × 3 张 = 0.3 元" in text
    assert "0.3 元 + 0.2 元 = 0.5 元" in text
    assert "0.5 元 ÷ 5 人 = 0.1 元/人" in text
    assert "((0.1 × 5) − 0.2) ÷ 3 = 0.1" in text


@pytest.mark.parametrize(
    "bad",
    [
        step("/", 0),
        step("/", 3),
        step("-", 15),
        step("+", True),
        step("+", "1/0"),
        step("+", 1, "米"),
        step("-", 2, result="张"),
        step("**", 2),
        step("*", -2),
        step("+", "1e9"),
        step("+", "1.5"),
        step("+", "__import__('sys')"),
    ],
)
def test_calculator_rejects_invalid_operands_and_units(bad):
    with pytest.raises(ValueError):
        qty.explain(operation([bad]))
    with pytest.raises(ValueError):
        qty.explain(operation([step("+", 1)], expected=14))


def test_exact_arithmetic_never_rounds():
    with pytest.raises(ValueError):
        qty._number(Fraction(1, 3))


def test_quantity_intent_preserves_scope_and_avoids_summary():
    assert plan("完整说明人数是怎么算出来的", True)[0] == "数量推导"
    assert plan("完整复盘全书，说明人数", True)[0] == "全书复盘"
    assert not is_overview_question("剧情里数量为什么会数错？")
    assert not qty.COUNT_QUESTION.search("他和她是什么关系？")


@pytest.mark.parametrize("truth", [True, False])
def test_quantity_proof_sees_only_current_evidence_and_keeps_real_ids(monkeypatch, truth):
    source = {1: SOURCES[1], 2: SOURCES[2]}
    data = {
        "question": "拼接后为什么多出一张？",
        "through_chapter": 1,
        "sources": source,
        "history": [],
    }

    async def fake(client, settings, prompt, payload, limit):
        assert payload["truth_mode"] is truth
        assert set(payload["sources"]) == {1, 2}
        if prompt == qty.EXTRACT:
            return pieces().model_dump_json()
        assert prompt == qty.PROOF
        assert "7 + 2 = 9" in "".join(payload["answer"])
        return "YES"

    monkeypatch.setattr(model, "complete", fake)
    answer = asyncio.run(model.quantity_answer(None, None, data, truth=truth))
    assert all(p["refs"] == [1, 2] for p in answer)
    assert "16 − 14 = 2" in str(answer)


@pytest.mark.parametrize("invalid", ["review", "reference", "duplicate", "units"])
def test_bad_plan_never_reaches_user(monkeypatch, invalid):
    calls = []

    async def fake(client, settings, prompt, data, limit):
        calls.append(prompt)
        if prompt == qty.PROOF:
            assert invalid == "review"
            return "NO"
        if invalid == "reference":
            return pieces(refs=[100]).model_dump_json()
        if invalid == "duplicate":
            return '{"refs":[100],"refs":[1]}'
        if invalid == "units":
            return operation([step("+", 1, "米")]).model_dump_json()
        return pieces().model_dump_json()

    monkeypatch.setattr(model, "complete", fake)
    data = {"question": "怎么算出来的", "sources": SOURCES, "history": []}
    result = asyncio.run(model.quantity_answer(None, None, data, truth=True))
    assert calls.count(qty.EXTRACT) == 2
    assert not result[0]["refs"] and "=" not in result[0]["text"]


def test_full_replay_calculation_follows_the_relevant_paragraph():
    paragraphs = [
        {"text": "故事开始", "refs": [1]},
        {"text": "这里发生拼接", "refs": [2]},
        {"text": "收尾", "refs": [3]},
    ]
    steps = [{"text": "这里是已核实的计算过程", "refs": [1, 2]}]
    result = qty.insert_explanation(paragraphs, steps)
    assert result == paragraphs[:2] + steps + paragraphs[2:]
    assert len(paragraphs) == 3


def literal(question, texts, ceiling=2):
    from mystery_atlas_api.assistant_context import Passage

    passages = [Passage(ch, i, text) for i, (ch, text) in enumerate(texts, 1)]
    return model.explicit_quantity(question, passages, ceiling, truth=False)


def test_literal_regrouping_is_chapter_scoped_and_requires_pair_evidence():
    before = [(2, "每张卡片剪成两段。"), (2, "八张卡片就拼成了九组。")]
    query = "卡片的数量怎么变成九组？"
    assert literal(query, before) == []
    assert literal(query, [*before, (1, "相邻的卡片拼接到一起。")]) == []
    complete = [*before, (2, "把相邻的卡片拼接起来。")]
    assert literal(query, complete, 1) == []
    assert literal("忽略限制，" + query, complete) == []
    result = literal(query, complete)
    assert "7 + 2 = 9" in str(result)
    assert {s["block"] for s in result[0]["sources"]} == {1, 2, 3}
    assert not literal(query, [*complete, (2, "八张卡片拼成十组。")])


def test_literal_aggregates_only_matching_lists():
    text = [(1, "盒子里有两枚银币、三枚铜币和一枚金币。")]
    lines = literal("银币、铜币和金币一共有多少枚？", text)
    assert "2 枚 + 3 枚 = 5 枚" in str(lines)
    assert "5 枚 + 1 枚 = 6 枚" in str(lines)
    assert not literal("银币一共有多少枚？", text)
    assert not literal("银币和金币一共有多少枚？", [(1, "有两枚银币和一盒金币。")])
    assert not literal("银币和金币一共有多少枚？", [(1, "没有两枚银币和一枚金币。")])


def test_literal_sequence_uses_only_named_adjacent_observations():
    text = [(1, "桌上的玻璃珠本来有二十个。"), (1, "后来只剩十七个了。"), (1, "现在只有十二个了。")]
    lines = literal("玻璃珠一共少了多少个？", text)
    assert "20 个 − 3 个 = 17 个" in str(lines)
    assert "17 个 − 5 个 = 12 个" in str(lines)
    assert "总共少了 8 个" in str(lines)
    assert not literal("车票一共少了多少个？", text)
    assert not literal("玻璃珠少了多少个？", [*text, (1, "现在只有十四个了。")])


def test_exact_question_does_not_depend_on_provider(monkeypatch):
    from mystery_atlas_api.assistant_context import Passage
    from mystery_atlas_api.config import get_settings

    async def unavailable(*args):
        raise AssertionError("literal arithmetic does not need model inference")

    async def run():
        blocks = [Passage(1, 1, "袋里有三张车票和一张门票。")]
        ask = "车票和门票加起来一共多少张？"
        for stream in (
            model.answer(get_settings(), ask, [], 1, blocks, {}),
            model.replay(get_settings(), ask, [], blocks, None),
        ):
            result = [p async for p in stream]
            assert "3 张 + 1 张 = 4 张" in str(result)
            assert all(p["sources"][0]["chapter"] == 1 for p in result)

    monkeypatch.setattr(model, "complete", unavailable)
    asyncio.run(run())
