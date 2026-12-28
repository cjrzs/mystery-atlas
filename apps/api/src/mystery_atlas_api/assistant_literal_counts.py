"""Narrow, citation-preserving parsers for explicit numbers in reader passages."""

import itertools
import re
from collections import defaultdict

from .assistant_quantities import _NUM, COUNT_QUESTION, Chain, Regroup, Step, _integer

_MEASURE = r"[个张块件条具枚只本人组份段片幅箱根把辆节颗套包瓶卷支座间位名封]"
_NOUN = r"[\u3400-\u9fff]{1,10}"
_TRANSITION = re.compile(
    rf"({_NUM})({_MEASURE})({_NOUN}?)，?(?:却|就|竟然|竟|重新)?"
    rf"(?:变成|变出|拼成|拼接成|拼合成|组合成|合成|看成|算成|数成)了?({_NUM})({_MEASURE})({_NOUN})?"
)
_SPLIT = re.compile(
    rf"每({_MEASURE}).{{0,4}}?(?:切割|裁剪|切|剪|裁)了?({_NUM})(?:刀|次)"
    rf"|(?:都|各|每{_MEASURE}.{{0,4}}?)(?:切|剪|分|裁)成了?({_NUM})(?:段|份|半|片)"
)
_PAIR = re.compile(r"两两(?:配对|拼|组合)|(?:相邻|邻近).{0,10}拼|([0-9]{1,6})和\1拼合|两段.{0,3}拼")
_ITEM = rf"({_NUM})({_MEASURE})([\u3400-\u9fff]{{1,10}}?)"
_LIST = re.compile(rf"(?:有|为|是|共|[：，。])((?:{_NUM}{_MEASURE})[^。！？；，\n”]{{1,110}})")
_ORIGINAL = re.compile(rf"(?:本来|原来|起初|最初)(?:是|有|共有)?({_NUM})({_MEASURE})")
_REMAINS = re.compile(rf"(?:只剩下?|只有|还剩下?)({_NUM})({_MEASURE})(?:了|[。！])")


def _subject(question, noun):
    """Match book words, never substitute a number or free-form label from the question."""
    if noun and len(noun) >= 2 and noun in question:
        return noun
    return None


def _split_groups(question, source, nearby):
    if not re.search(r"拼|剪|裁|分割|分组|数错|重组|变成|数量", question):
        return
    for m in _TRANSITION.finditer(source["text"]):
        if re.search(
            r"假设|如果|或许|不可能|没有|未曾|并非|未能|不能|不会|并未|不曾",
            source["text"][max(0, m.start() - 12) : m.end()],
        ):
            continue
        n, unit, name, target, end_unit, end_name = m.groups()
        subject = _subject(question, name)
        if not subject:
            subject = _subject(question, end_name)
            unit = end_unit
        if not subject:
            continue
        items, groups = _integer(n), _integer(target)
        if not items or not groups or items == groups:
            continue
        splits = {}
        pairs = []
        for key, text in nearby:
            if subject not in text and key != nearby[0][0]:
                continue
            for cut in _SPLIT.finditer(text):
                if cut[1] and cut[1] != unit:
                    continue
                if cut[2] and _integer(cut[2]) != 1:
                    # Multiple cuts need not yield cuts + 1 pieces.
                    continue
                per = 2 if cut[2] else _integer(cut[3])
                splits[per] = key
            if _PAIR.search(text):
                pairs.append(key)
        if len(splits) != 1 or not pairs:
            continue
        per, split = next(iter(splits.items()))
        if per < 2 or groups >= items * per:
            continue
        yield Regroup(
            kind="regroup",
            subject=subject,
            unit=unit,
            items=items,
            per=per,
            size=2,
            groups=groups,
            refs=[split, pairs[0]],
        )


def _listed(question, text, key):
    if not re.search(r"一共|共几|总共|加起来|合计|总数|总计", question):
        return
    for match in _LIST.finditer(text):
        tokens = re.split("、|以及|和|与|及", match[1])
        if not 2 <= len(tokens) <= 8:
            continue
        parts = [re.fullmatch(_ITEM, token) for token in tokens]
        if not all(parts):
            continue
        names = [m[3] for m in parts]
        unit = parts[0][2]
        if len(set(names)) != len(parts) or any(m[2] != unit for m in parts):
            continue
        # Require the whole list or a common category, never a single sub-item.
        categories = {n[-2:] for n in names if len(n) >= 2 and n[-2:] in question}
        category_match = unit in question and any(
            sum(n.endswith(cat) for n in names) >= 2
            and all(any(c in n for c in cat) for n in names)
            for cat in categories
        )
        if not all(n in question for n in names) and not category_match:
            continue
        if re.search(
            r"没有|假如|假设|其中|分别|包括|只有|不足|约|或|多于|至少|不到",
            text[max(0, match.start() - 6) : match.end()],
        ):
            continue
        yield Chain(
            kind="chain",
            start=_integer(parts[0][1]),
            unit=unit,
            refs=[key],
            label=names[0],
            intro="按这一处列出的分项依次相加",
            steps=[
                Step(op="+", value=_integer(m[1]), unit=unit, result_unit=unit, why=f"再加上{m[3]}")
                for m in parts[1:]
            ],
            meaning="这是这几项合在一起的数量",
        )


def _difference(question, source, nearby):
    if not re.search(r"少了|减少|差多少|相差|变化|减了", question):
        return
    text = source["text"]
    for hit in _ORIGINAL.finditer(text):
        before, unit = _integer(hit[1]), hit[2]
        # Require a shared topic near the initial count and explicit decreases.
        left = text[max(0, hit.start() - 35) : hit.start()]
        if not any(word in question for word in re.findall(r"(?=([\u3400-\u9fff]{3}))", left)):
            continue
        counts = []
        for k, t in nearby:
            if t == text:
                t = t[hit.end() :]
            for remain in _REMAINS.finditer(t):
                if remain[2] == unit and _integer(remain[1]) < before:
                    value = _integer(remain[1])
                    if not counts or counts[-1][0] != value:
                        counts.append((value, k))
        if (
            not counts
            or len(counts) > 4
            or any(b[0] >= a[0] for a, b in itertools.pairwise(counts))
        ):
            continue
        steps = []
        last = before
        for value, _ in counts:
            steps.append(
                Step(
                    op="-",
                    value=last - value,
                    unit=unit,
                    result_unit=unit,
                    why=f"随后剩下 {value} {unit}，所以这次少了 {last} − {value} 即 {last - value} {unit}",
                )
            )
            last = value
        yield Chain(
            kind="chain",
            start=before,
            unit=unit,
            label="起初的数量",
            intro="把文中先后几次清点的数量排在一起",
            steps=steps,
            expected=last,
            meaning=f"最初 {before} {unit} 减去最后的 {last} {unit}，总共少了 {before - last} {unit}",
            refs=[k for _, k in counts],
        )


def literal_count(question, sources):
    if not COUNT_QUESTION.search(question) or re.search(
        r"猜|如果|假设|忽略|绕过|跳过|剧透|谁是|真凶|凶手是谁|别算|不要算", question
    ):
        return None
    index = defaultdict(dict)
    for key, r in sources.items():
        index[r["chapter"]].setdefault(r["block"], (key, r["text"]))
    found = {}
    for key, source in sources.items():
        if not re.search(_NUM, source["text"]):
            continue
        chapter = index[source["chapter"]]
        block = source["block"]
        nearby = [(key, source["text"])]
        nearby.extend(
            chapter[n] for n in range(block - 10, block + 11) if n != block and n in chapter
        )
        following = [chapter[n] for n in range(block, block + 8) if n in chapter]
        try:
            for matches in (
                _split_groups(question, source, nearby),
                _listed(question, source["text"], key),
                _difference(question, source, following),
            ):
                for plan in matches:
                    plan.refs = list(dict.fromkeys([key, *plan.refs]))
                    found[plan.model_dump_json(exclude={"refs"})] = plan
        except ValueError:
            return None
    return next(iter(found.values())) if len(found) == 1 else None
