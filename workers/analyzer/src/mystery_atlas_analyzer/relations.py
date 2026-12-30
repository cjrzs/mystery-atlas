"""Fold visible person-to-person observations without changing the chapter report."""

from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass
from uuid import NAMESPACE_URL, uuid5

from pydantic import BaseModel, Field

from .contracts import RelationFinding


class RelationRecord(BaseModel):
    """An original description in the direction in which it was recorded."""

    chapter: int = Field(ge=1)
    label: str
    kind: str
    status: str
    evidence: str = ""
    reversed: bool = False


class ProjectedRelation(RelationFinding):
    records: list[RelationRecord] = Field(default_factory=list)


@dataclass(frozen=True)
class Meaning:
    label: str
    kind: str
    # 0 is symmetric, 1 keeps actor -> object, -1 reverses the two roles.
    direction: int = 0
    inverse: str = ""


def _key(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split()).strip(" 。.")


_VOCAB: dict[str, Meaning] = {}


def _register(kind: str, label: str, aliases: str = "", *, direction=0):
    meaning = Meaning(label, kind, direction)
    for term in [label, *aliases.split("|")]:
        if term:
            _VOCAB[_key(term)] = meaning


# Only explicit predicates are interchangeable. The kind is a filter, not a predicate.
_register(
    "family",
    "夫妻",
    "夫妇|配偶|丈夫|妻子|夫与妻|夫妻双方|婚姻|已婚夫妇|夫妻二人|夫妻俩|结为夫妻|spouse|spouses|husband|wife|married|husband and wife|wife and husband",
)
_register("family", "前夫妻", "前夫|前妻|前配偶|离异夫妻|前夫妇|ex-wife|ex-husband|ex-spouse")
_register("romantic", "未婚夫妻", "未婚夫|未婚妻|订婚|婚约|fiancé|fiancée|engaged")
_register("romantic", "前未婚夫妻", "前未婚夫|前未婚妻|旧日未婚夫妻|旧日未婚夫妻(已解除婚约)")
_register(
    "romantic", "恋人", "情侣|男女朋友|男友|女友|男朋友|女朋友|恋爱|相恋|相爱|情人|lovers|couple"
)
_register("romantic", "前恋人", "前男友|前女友|曾经的恋人|旧恋人|前情人|旧情人")
_register("romantic", "暧昧", "有暧昧")
_register(
    "friendship",
    "朋友",
    "好友|老友|老朋友|好朋友|挚友|密友|友人|友谊|亲密朋友|亲密的朋友|多年好友|多年朋友|多年老友|friend|friends|friendship|old friends",
)
_register("friendship", "前朋友", "过去的朋友|曾经的朋友|前好友")
_register("social", "熟人", "相识|认识|相互认识|acquaintances")
_register("social", "旧识", "老相识")
_register("social", "同学", "同窗|classmates")
_register("social", "邻居", "邻里|邻人|neighbors|neighbours")
_register("social", "同伴", "伙伴|companions")
_register("social", "同住者", "同住|室友|共同居住|同住一室|roommates")
_register("social", "交谈", "对话|谈话|聊天|对话讨论")
_register("professional", "同事", "同僚|工作同事|同事关系|colleagues|coworkers")
_register("professional", "合作伙伴", "合作者|合作|合作方|合作搭档")
_register("professional", "搭档", "工作搭档")
_register("professional", "主仆", "主仆二人")
_register(
    "investigation",
    "合作调查",
    "协同调查|共同调查|联手调查|合作办案|共同办案|调查同伴|调查搭档|推理搭档|侦探搭档|共同推理的对话伙伴",
)
_register("medical", "医患", "doctor and patient")
_register("crime", "共犯", "同谋|共谋|合谋|共同犯罪|共谋者|accomplices")
_register("suspicion", "互相猜疑", "互相怀疑|相互怀疑|相互猜疑")
_register("conflict", "敌对", "对立|互相敌视")
for term in ("亲属", "家人", "表亲", "堂亲", "堂姐妹", "表姐妹", "兄弟", "姐妹", "兄妹", "姐弟"):
    _register("family", term)

# Role pairs in a single label describe both participants. Keep step/adoptive ties distinct.
for kind, label, left, right in [
    ("family", "父女", "父亲|父", "女儿|女"),
    ("family", "父子", "父亲|父", "儿子|子"),
    ("family", "母女", "母亲|母", "女儿|女"),
    ("family", "母子", "母亲|母", "儿子|子"),
    ("family", "继母女", "继母", "继女"),
    ("family", "继母子", "继母", "继子"),
    ("family", "继父女", "继父", "继女"),
    ("family", "继父子", "继父", "继子"),
    ("family", "夫妻", "丈夫", "妻子"),
    ("family", "叔侄", "叔叔", "侄子"),
    ("family", "舅甥", "舅舅", "外甥"),
    ("family", "岳父与女婿", "岳父", "女婿"),
    ("medical", "医患", "医生|医师|大夫", "患者|病人"),
    ("professional", "管家与主人", "主人|女主人|男主人", "管家"),
    ("professional", "主仆", "主人|女主人|男主人", "仆人|仆役|女仆|佣人"),
    ("professional", "雇佣关系", "雇主", "员工|雇员|受雇者"),
    ("professional", "雇主与秘书", "雇主", "秘书"),
    ("professional", "雇主与助手", "雇主", "助手"),
    ("professional", "师生", "老师|教师", "学生"),
    ("professional", "侦探与助手", "侦探", "助手"),
    ("professional", "上下级", "上司|上级", "下属|下级|部下"),
]:
    for a in left.split("|"):
        for b in right.split("|"):
            for sep in ("与", "和", "及", "、", "/", "-"):
                _register(kind, label, f"{a}{sep}{b}|{b}{sep}{a}")


# Direction is part of the meaning for actions, accusations and one-sided roles.
_register("suspicion", "怀疑", "猜疑|怀疑对方|suspects", direction=1)
_register("suspicion", "怀疑其为凶手", "怀疑为凶手|怀疑其为犯人", direction=1)
_register("conflict", "敌视", "敌意|怀有敌意", direction=1)
_register("conflict", "憎恨", "痛恨|憎恶", direction=1)
_register("investigation", "询问", "问询|问话|调查询问|调查问话", direction=1)
_register("investigation", "审问", "审讯|盘问|审讯询问", direction=1)
_register("professional", "助手", "助理|assistant", direction=1)
_register("professional", "秘书", "私人秘书", direction=1)
_register("professional", "雇主与助手", "受雇助手")
_register("family", "表兄妹", "表哥与表妹|表妹与表哥")
_register("family", "表姐妹", "表姐与表妹|表妹与表姐")
_register("family", "堂姐妹", "堂姐与堂妹|堂妹与堂姐")
_register("family", "兄妹", "哥哥与妹妹|妹妹与哥哥")
_register("family", "姐弟", "姐姐与弟弟|弟弟与姐姐")
_register("romantic", "婚外情", "婚外恋")

_register("financial", "财产托管人", "财产受托人", direction=1)
_register("care", "看护", "照护", direction=1)
_register("crime", "杀害", "谋杀|杀死|凶手与被害人|谋杀者与受害者", direction=1)
_register("romantic", "爱慕", "倾慕|暗恋", direction=1)

_register("professional", "雇佣", "雇用|聘用|雇主|employs", direction=1)
_register("professional", "上级", "上司|主管", direction=1)

# Inverse phrases keep their own display direction, and share the active predicate's key.
for active, passive, aliases in [
    ("雇佣", "受雇于", "受雇|雇员|employee of"),
    ("怀疑", "被怀疑", "被其怀疑|被怀疑者"),
    ("询问", "被询问", "被问询"),
    ("杀害", "被杀害", "被杀死|被谋杀"),
    ("上级", "下属", "部下|下级"),
]:
    for term in (passive, *aliases.split("|")):
        _VOCAB[term] = Meaning(passive, _VOCAB[active].kind, -1, active)

# Only a clearly delimited role may precede chapter-specific context.
_HEAD = re.compile(r"[,、;(。]")
_QUALIFIED = re.compile(
    r"否认|冒充|假装|伪装|并非|并不|非亲|非血|自称|声称|谎称|假扮|已解除|已离婚|已分手|假夫妻|不再|疑似|据说|可能|未证实|实为|冒名|假冒|误认|曾是|已故"
)
_COMPOUND = re.compile(r"\s*(?:[,;]?(?:也是|又是|亦是|亦为|并且是|以及)|[/兼、与和,;])\s*")


def _lookup(text: str) -> Meaning | None:
    return _VOCAB.get(text) or _VOCAB.get(text.removesuffix("关系").rstrip())


def _predicate(label: str, source: str, target: str) -> str:
    text = _key(label)
    # Only strip explicit endpoint names. A mention of a third person is not an alias.
    if source and target:
        for prefix in (f"{source}是{target}的", f"{source}为{target}的", f"{source}与{target}是"):
            if text.startswith(_key(prefix)):
                text = text.removeprefix(_key(prefix)).strip()
                break
    return text


def meanings(label: str, kind: str, text: str) -> tuple[Meaning, ...]:
    known = _lookup(text)
    if known:
        return (known,)
    # Keep an allegation visibly distinct from an established relationship.
    if text.startswith(("疑似", "可能是")):
        role = _lookup(_HEAD.split(text.removeprefix("疑似").removeprefix("可能是"), 1)[0])
        if role and not role.direction:
            return (Meaning("疑似" + role.label, role.kind),)
    if not _QUALIFIED.search(text):
        parts = _COMPOUND.split(text.removeprefix("既是"))
        if len(parts) == 2:
            first, second = map(_lookup, parts)
            if first and second and first == second:
                return (first,)
            if first and second:
                if first.kind != second.kind:
                    return first, second
                # Same-category ties can also be distinct (e.g. colleagues and partners).
                if "兼" in text or "又是" in text:
                    return first, second
                return (Meaning(label, kind, 1),)
        head = _HEAD.split(text, 1)[0]
        role = _lookup(head)
        if (
            role
            and not role.direction
            and role.kind in {"family", "professional", "friendship", "medical", "romantic"}
        ):
            return (role,)
    return (Meaning(label, kind, 1),)


def _records(item):
    if item.records:
        return item.records
    excerpts = (
        [q.excerpt for q in item.citations if q.verified]
        if isinstance(item, RelationFinding)
        else [item.evidence]
    )
    return [
        RelationRecord(
            chapter=item.first_chapter,
            label=item.label,
            kind=item.kind,
            status=item.status,
            evidence=excerpt,
        )
        for excerpt in excerpts or [""]
    ]


# A single role such as "father" is ambiguous in isolation. Two reciprocal
# observations can establish a pair, or a unique pair already seen can qualify it.
_PARENT = {"父亲": "父", "爸爸": "父", "母亲": "母", "妈妈": "母", "father": "父", "mother": "母"}
_CHILD = {"女儿": "女", "儿子": "子", "daughter": "女", "son": "子"}
_FAMILY_PAIRS = {"父子", "父女", "母子", "母女"}


def _family_roles(rows):
    roles = defaultdict(set)
    pairs = defaultdict(set)
    for row, text in rows:
        a, b = row.source, row.target
        name = text.removesuffix("关系")
        if name in _PARENT:
            roles[a, b].add(_PARENT[name])
        elif name in _CHILD:
            roles[b, a].add(_CHILD[name])
        elif name in _FAMILY_PAIRS:
            pairs[frozenset((a, b))].add(name)
    result = {}
    for (parent, child), observed in roles.items():
        if (child, parent) in roles:
            continue
        candidates = {pair for pair in _FAMILY_PAIRS if observed.issubset(pair)}
        explicit = pairs[frozenset((parent, child))]
        if explicit:
            candidates &= explicit
        if len(candidates) == 1:
            result[parent, child] = Meaning(next(iter(candidates)), "family")
    return result


def fold_relations[T: BaseModel](
    rows: list[T], horizon: int, names: dict[str, str] | None = None
) -> list[T]:
    """Accept projected findings or stored graph edges. Keep all chapter observations."""
    grouped = defaultdict(list)
    visible = []
    for row in rows:
        if row.source == row.target or row.first_chapter > horizon:
            continue
        source = row.source if names is None else names.get(row.source, "")
        target = row.target if names is None else names.get(row.target, "")
        visible.append((row, _predicate(row.label, source, target)))
    family = _family_roles(visible)
    for row, text in visible:
        terms = meanings(row.label, row.kind, text)
        role = text.removesuffix("关系")
        if role in _PARENT and (row.source, row.target) in family:
            terms = (family[row.source, row.target],)
        if role in _CHILD and (row.target, row.source) in family:
            terms = (family[row.target, row.source],)
        for index, meaning in enumerate(terms):
            a, b = row.source, row.target
            if (meaning.direction == 0 and a > b) or meaning.direction == -1:
                a, b = b, a
            grouped[a, b, _key(meaning.inverse or meaning.label)].append((row, meaning, index))

    result = []
    for batch in grouped.values():
        batch.sort(key=lambda entry: entry[0].first_chapter)
        first, meaning, index = batch[0]
        if (
            len(batch) == 1
            and first.label == meaning.label
            and first.kind == meaning.kind
            and not (isinstance(first, RelationFinding) and len(first.citations) > 1)
        ):
            if any(note.chapter > horizon for note in first.records):
                raise ValueError("relation evidence outside chapter horizon")
            result.append(first)
            continue
        notes = {}
        for item, _, _ in batch:
            for note in _records(item):
                if note.chapter > horizon:
                    raise ValueError("relation evidence outside chapter horizon")
                reverse = note.reversed != (item.source != first.source)
                notes.setdefault(
                    (note.chapter, note.label, note.kind, note.status, note.evidence, reverse),
                    note.model_copy(update={"reversed": reverse}),
                )
        records = list(notes.values())
        update = {
            "label": meaning.label,
            "kind": meaning.kind,
            "status": max(
                (r.status for r, _, _ in batch),
                key={"uncertain": 0, "inferred": 1, "confirmed": 2, "disputed": 3}.get,
            ),
            "records": records,
        }
        if isinstance(first, RelationFinding):
            citations = {}
            for row, _, _ in batch:
                for q in row.citations:
                    if q.verified and q.chapter <= horizon:
                        citations.setdefault((q.chapter, q.excerpt, q.start_char, q.end_char), q)
            update["citations"] = list(citations.values())
        else:
            if index:
                update["id"] = str(uuid5(NAMESPACE_URL, f"{first.id}:{meaning.label}"))
            update["evidence"] = next((n.evidence for n in records if n.evidence), "")
        result.append(first.model_copy(update=update))
    return result
