import pytest

from mystery_atlas_analyzer.contracts import (
    CaseFact,
    ChapterAnalysis,
    IdentityLink,
    PersonFinding,
    RelationFinding,
    SourceCitation,
)
from mystery_atlas_analyzer.identities import Review, candidates, project, review_identities


def quote(n, text):
    return SourceCitation(chapter=n, excerpt=text, verified=True)


def chapter(n, *people, relations=()):
    return ChapterAnalysis(
        chapter_number=n,
        chapter_title="本章",
        summary="摘要",
        people=[
            PersonFinding(
                name=name,
                first_chapter=1,
                aliases=list(aliases),
                citations=[quote(n, name + "到场")],
            )
            for name, *aliases in people
        ],
        relations=[
            RelationFinding(
                source=a,
                target=b,
                kind="family",
                label="家人",
                first_chapter=1,
                citations=[quote(n, a + "见到" + b)],
            )
            for a, b in relations
        ],
    )


@pytest.mark.parametrize(
    ("long", "short"),
    [
        ("夏洛克·福尔摩斯", "福尔摩斯"),
        ("Sherlock Holmes", "Holmes"),
        ("工藤新一", "新一"),
        ("张建国", "老张"),
        ("张建国", "张警官"),
    ],
)
def test_forward_and_reverse_aliases_and_chapter_boundaries(long, short):
    chapters = [
        chapter(1, (short,), ("顾宁",), relations=[(short, "顾宁")]),
        chapter(2, (long, short), ("顾宁",), relations=[(long, "顾宁")]),
    ]
    before = project(chapters, 1, [])
    assert before.resolve(long) is None
    after = project(chapters, 2, [])
    assert after.resolve(short) == long
    assert len(after.people) == 2 and len(after.relations) == 1
    assert after.relations[0].source == long and after.relations[0].first_chapter == 1
    assert after.reveal[short.casefold()] == 2
    assert chapters[0].people[0].name == short


def test_long_surnames_and_professions_need_corroboration():
    chapters = [chapter(1, ("长谷川诚",), ("北川悠",)), chapter(2, ("长谷川",), ("北川医师",))]
    assert len(project(chapters, 2, []).people) == 4
    assert {(c.link.left, c.link.right) for c in candidates(chapters)} == {
        ("长谷川", "长谷川诚"),
        ("北川医师", "北川悠"),
    }
    chapters.append(chapter(3, ("长谷川宏",), ("北川律",)))
    assert not candidates(chapters)


def test_possessive_family_reference_is_not_a_short_form():
    chapters = [chapter(1, ("顾宁", "顾宁的女儿"), ("顾宁的女儿",), ("顾宁之父",))]
    assert len(project(chapters, 1, []).people) == 3
    assert not candidates(chapters)


def test_shared_surnames_relative_terms_and_direct_interactions_stay_distinct():
    chapters = [
        chapter(
            1,
            ("王明", "王先生", "爸爸"),
            ("王立", "爸爸"),
            ("王先生",),
            ("林雨", "小雨"),
            ("小雨",),
            relations=[("林雨", "小雨")],
        )
    ]
    cast = project(chapters, 1, [])
    assert len(cast.people) == 5 and cast.resolve("爸爸") is None
    assert cast.resolve("王先生") == "王先生"
    assert len(cast.relations) == 1
    assert not candidates(chapters)
    assert project([chapter(1, ("张明", "张警官"), ("张立",))], 1, []).resolve("张警官") is None


def test_reveal_requires_verified_evidence_and_does_not_override_family():
    chapters = [chapter(1, ("顾宁",)), chapter(2, ("黑衣人",)), chapter(3, ("顾宁",))]
    ref = quote(3, "黑衣人就是顾宁")
    fact = CaseFact(
        kind="identity",
        title="真实姓名",
        detail=ref.excerpt,
        people=["顾宁", "黑衣人"],
        status="confirmed",
        citations=[ref],
    )
    assert not candidates(chapters, [fact.model_copy(update={"status": "inferred"})])
    link = candidates(chapters, [fact])[0].link
    assert len(project(chapters, 2, [link]).people) == 2
    assert len(project(chapters, 3, [link]).people) == 1
    broken = link.model_copy(update={"evidence": [ref.model_copy(update={"verified": False})]})
    assert len(project(chapters, 3, [broken]).people) == 2
    chapters.append(chapter(4, ("顾宁",), relations=[("黑衣人", "顾宁")]))
    assert len(project(chapters, 4, [link]).people) == 2


def test_alias_cannot_bridge_two_people_through_a_third_name():
    chapters = [chapter(1, ("张明",), ("张先生",), ("阿明",), relations=[("张先生", "阿明")])]
    links = [
        IdentityLink(left=a, right="张明", kind="context", reveal=1, evidence=[quote(1, a)])
        for a in ("张先生", "阿明")
    ]
    cast = project(chapters, 1, links)
    assert len(cast.people) == 2 and len(cast.relations) == 1


def test_earlier_nickname_does_not_block_a_verified_short_name():
    chapters = [chapter(1, ("林若秋",)), chapter(2, ("小鹿",)), chapter(3, ("若秋",))]
    links = [
        IdentityLink(
            left="小鹿",
            right="林若秋",
            kind="context",
            reveal=2,
            evidence=[quote(2, "林若秋的外号是小鹿")],
        ),
        IdentityLink(
            left="若秋",
            right="林若秋",
            kind="short",
            reveal=3,
            evidence=[quote(3, "大家叫林若秋为若秋")],
        ),
    ]
    early = project(chapters, 2, links)
    assert early.resolve("小鹿") == "林若秋" and early.resolve("若秋") is None
    for order in (links, links[::-1]):
        cast = project(chapters, 3, order)
        assert len(cast.people) == 1
        assert cast.resolve("若秋") == cast.resolve("小鹿") == "林若秋"
        assert cast.reveal["小鹿"] == 2 and cast.reveal["若秋"] == 3
    chapters.append(chapter(4, ("黑衣人",), relations=[("若秋", "黑衣人")]))
    links.append(
        IdentityLink(
            left="黑衣人",
            right="林若秋",
            kind="identity",
            reveal=4,
            evidence=[quote(4, "有人称黑衣人是林若秋")],
        )
    )
    assert len(project(chapters, 4, links).people) == 2


def test_ambiguous_model_decisions_are_not_committed():
    batch = candidates([chapter(1, ("John Grey",)), chapter(2, ("Grey",))])
    assert len(batch) == 1

    class Adapter:
        def generate(self, **kwargs):
            assert kwargs["task"] == "identity_review"
            return Review(decisions=[{"number": 0, "decision": "uncertain"}])

    assert not review_identities(batch, Adapter(), "test")

    class Broken:
        def generate(self, **kwargs):
            return Review(decisions=[])

    with pytest.raises(ValueError, match="编号"):
        review_identities(batch, Broken(), "test")


def test_speaker_relative_references_resolve_in_their_own_chapter_only():
    chapters = []
    for n, name in enumerate(["林青", "方远"], 1):
        ch = chapter(n, (name, "爸爸"), ("小雨",), relations=[("爸爸", "小雨")])
        ch.people[0].citations = [quote(n, "小雨管" + name + "叫爸爸")]
        chapters.append(ch)
    cast = project(chapters, 2, [])
    assert cast.resolve("爸爸") is None
    assert [r.source for r in cast.relations] == ["林青", "方远"]


def test_short_name_without_corroboration_and_ambiguous_title_remain_separate():
    chapters = [chapter(1, ("林小雨", "小雨"), ("小雨",)), chapter(2, ("林小雨",))]
    chapters[0].people[0].citations[0].verified = False
    assert len(project(chapters, 1, []).people) == 2
    later = project(chapters, 2, [])
    assert len(later.people) == 1 and later.reveal["小雨"] == 2


def test_relative_in_role_overrules_model_even_without_a_family_edge():
    chapters = [chapter(1, ("林森",), ("安娜",)), chapter(2, ("安娜·林森",))]
    chapters[1].people[0].role = "林森的女儿，画家"
    links = [
        IdentityLink(
            left=name,
            right="安娜·林森",
            kind="short",
            reveal=2,
            evidence=[quote(2, "安娜·林森来了")],
        )
        for name in ("林森", "安娜")
    ]
    for order in (links, links[::-1]):
        cast = project(chapters, 2, order)
        assert cast.resolve("安娜") == "安娜·林森"
        assert cast.resolve("林森") == "林森"
        assert len(cast.people) == 2


def test_separate_given_name_and_surname_need_a_unique_full_name_anchor():
    chapters = [chapter(1, ("克里斯·戴维斯", "克里斯"), ("克里斯",)), chapter(2, ("戴维斯",))]
    link = IdentityLink(
        left="戴维斯",
        right="克里斯·戴维斯",
        kind="short",
        reveal=2,
        evidence=[quote(2, "戴维斯到场")],
    )
    assert len(project(chapters, 2, []).people) == 2
    assert len(project(chapters, 2, [link]).people) == 1
    chapters.append(chapter(3, ("珍妮·戴维斯",)))
    assert len(project(chapters, 3, [link]).people) == 3


def test_equivalent_medical_titles_and_incompatible_shared_aliases():
    chapters = [chapter(1, ("胡宁医生", "胡宁"), ("胡宁",)), chapter(2, ("胡宁大夫", "胡宁"))]
    assert len(project(chapters, 2, []).people) == 1
    chapters.append(chapter(3, ("胡宁警官", "胡宁")))
    assert len(project(chapters, 3, []).people) == 4
