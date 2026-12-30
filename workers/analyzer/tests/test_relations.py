import pytest

from mystery_atlas_analyzer.contracts import (
    ChapterAnalysis,
    PersonFinding,
    RelationFinding,
    SourceCitation,
)
from mystery_atlas_analyzer.identities import project
from mystery_atlas_analyzer.relations import ProjectedRelation, fold_relations


def fact(label, chapter=1, *, reverse=False, kind="unknown", status="confirmed"):
    return ProjectedRelation(
        source="林青" if not reverse else "沈舟",
        target="沈舟" if not reverse else "林青",
        first_chapter=chapter,
        label=label,
        kind=kind,
        status=status,
        citations=[SourceCitation(chapter=chapter, excerpt=f"引文{chapter}", verified=True)],
    )


@pytest.mark.parametrize(
    "label,reciprocal,expected",
    [
        ("丈夫", "妻子", "夫妻"),
        ("夫妻关系", "夫妇", "夫妻"),
        ("妻子与丈夫", "夫妻，约好下周去旅行", "夫妻"),
        ("林青是沈舟的妻子", "配偶", "夫妻"),
        ("父亲", "女儿", "父女"),
        ("林青是沈舟的父亲", "沈舟是林青的女儿", "父女"),
        ("儿子", "母亲", "母子"),
        ("父女", "父女关系", "父女"),
        ("继女与继母", "继母女关系", "继母女"),
        ("好友", "老朋友", "朋友"),
        ("朋友", "Friends", "朋友"),
        ("恋人", "情侣", "恋人"),
        ("合作调查", "共同办案", "合作调查"),
        ("同事", "同僚", "同事"),
        ("医师与患者", "病人与医生", "医患"),
        ("雇佣", "受雇于", "雇佣"),
        ("部下", "上司", "下属"),
        ("被怀疑", "怀疑", "被怀疑"),
        ("被询问", "问询", "被询问"),
        ("杀害", "被杀害", "杀害"),
        ("疑似父子（邻居暗示）", "可能是父子", "疑似父子"),
    ],
)
def test_reciprocal_labels_preserve_sources(label, reciprocal, expected):
    a = fact(label, kind="social", status="inferred")
    b = fact(reciprocal, 3, reverse=True)
    (merged,) = fold_relations([b, a, a], 3)
    assert merged.label == expected
    assert merged.first_chapter == 1 and merged.status == "confirmed"
    assert (merged.source, merged.target) == (a.source, a.target)
    assert [(r.label, r.chapter, r.reversed) for r in merged.records] == [
        (label, 1, False),
        (reciprocal, 3, True),
    ]
    assert [q.excerpt for q in merged.citations] == ["引文1", "引文3"]
    assert not a.records and a.label == label and a.kind == "social"
    assert fold_relations([merged], 3) == [merged]


@pytest.mark.parametrize("predicate", ["怀疑", "询问", "雇佣", "暗恋", "杀害", "借款", "跟踪"])
def test_directed_predicates_have_two_valid_directions(predicate):
    rows = [fact(predicate), fact(predicate, reverse=True)]
    assert len(fold_relations(rows, 1)) == 2


@pytest.mark.parametrize(
    "labels",
    [
        ["夫妻", "前夫妻", "未婚夫妻", "前未婚夫妻", "伪装夫妻"],
        ["父女", "继父女", "疑似父女", "父女（非血亲）"],
        ["朋友", "同事", "合作者", "同学", "邻居"],
        ["调查", "调查问话", "怀疑", "怀疑其为凶手", "互相怀疑"],
        ["喜欢", "恋人", "婚外情", "前恋人", "爱慕"],
        ["指控偷窃", "指控谋杀", "借款", "还款"],
        ["杀害", "企图杀害", "否认杀害", "涉嫌杀害"],
    ],
)
def test_distinct_meanings_never_collapse_just_because_kind_or_quote_matches(labels):
    rows = [fact(label, kind="social") for label in labels]
    assert len(fold_relations(rows, 1)) == len(rows)


def test_compounds_split_into_distinct_roles_and_consolidate_independently():
    rows = [fact("朋友兼同事"), fact("好友", 2, reverse=True), fact("同事", 3)]
    merged = fold_relations(rows, 3)
    assert {r.label for r in merged} == {"朋友", "同事"}
    assert [[n.chapter for n in r.records] for r in merged] == [[1, 2], [1, 3]]
    assert fold_relations(merged, 3) == merged


def test_dispute_survives_and_future_knowledge_does_not_change_past_records():
    people = [PersonFinding(name=name, first_chapter=1) for name in ("林青", "沈舟")]
    chapters = [
        ChapterAnalysis(
            chapter_number=n,
            chapter_title="章节",
            summary="摘要",
            people=people,
            relations=[RelationFinding.model_validate(row.model_dump(exclude={"records"}))],
        )
        for n, row in enumerate(
            [
                fact("夫妇", status="inferred"),
                fact("配偶", 2, reverse=True),
                fact("夫妻", 3, status="disputed"),
            ],
            1,
        )
    ]
    frozen = [ch.model_dump_json() for ch in chapters]
    (full,) = project(chapters, 3, []).relations
    assert full.status == "disputed"
    assert len(full.records) == 3
    (early,) = project(chapters, 1, []).relations
    assert early.status == "inferred"
    assert "引文2" not in early.model_dump_json()
    assert "引文3" not in early.model_dump_json()
    assert [ch.model_dump_json() for ch in chapters] == frozen


def test_ambiguous_child_roles_are_not_guessed_or_read_ahead():
    rows = [fact("父亲"), fact("女儿", 2, reverse=True), fact("儿子", 3, reverse=True)]
    assert fold_relations(rows, 1)[0].label == "父亲"
    assert [r.label for r in fold_relations(rows, 2)] == ["父女"]
    assert len(fold_relations(rows, 3)) == 3
