"""Context window sizing helpers for the reader assistant."""

import json
import re

from .assistant_quantities import COUNT_QUESTION

DISCUSSION_RE = re.compile(
    r"怎么看|你觉得|你认为|看法|怎么理解|如何理解|解读|什么意思|意味着|用意|作用|"
    r"感受|可疑|可信吗|可靠|合理吗|说得通|有道理|分析一下|写法|叙事|为什么|为何|"
    r"\b(?:why|interpret|opinion|what do you think|how do you read)\b",
    re.IGNORECASE,
)


def requests_quote(question: str) -> bool:
    """Distinguish requests for actual wording from instructions to paraphrase."""
    return bool(
        re.search(r"引用|原话|原句|原文|摘录|\b(?:quote|verbatim)\b", question, re.IGNORECASE)
        and not re.search(
            r"(?:别|不要|不用|无需|不必|避免|禁止|不想).{0,8}(?:引用|原话|原句|原文|摘录)"
            r"|(?:do not|don't|without|no)\s+(?:quot\w*|verbatim)",
            question,
            re.IGNORECASE,
        )
    )


def count(value) -> int:
    s = (
        value
        if isinstance(value, str)
        else json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    )
    return (len(s.encode("utf-8")) + 1) // 2


def plan(question: str, truth: bool) -> tuple[str, int, int]:
    if COUNT_QUESTION.search(question) and not re.search(
        r"复盘|全案|从头到尾|reconstruct|review", question, re.IGNORECASE
    ):
        return ("数量推导", 30000, 72000) if truth else ("数量推导", 6500, 18000)
    if truth and re.search(
        r"复盘|全案|全过程|完整|全书|从头到尾|reconstruct|review", question, re.IGNORECASE
    ):
        return "全书复盘", 52000, 120000
    if truth:
        return "真相追问", 30000, 72000
    if requests_quote(question):
        return "原句核对", 6500, 18000
    if DISCUSSION_RE.search(question):
        return "阅读讨论", 6500, 18000
    if re.search(
        r"讲了什么|说了什么|写了什么|什么故事|什么内容|主要内容|主要讲|剧情|梗概|大意|简介|概要|概览|故事线|主线|脉络|目前发生了什么|前几章|总结|概括|story|summary|summarize|plot|overview",
        question,
        re.IGNORECASE,
    ):
        return "剧情概览", 22000, 36000
    if re.search(
        r"一共|总共|共计|累计|总额|合计|\b(?:total|sum|altogether|combined)\b",
        question,
        re.IGNORECASE,
    ):
        return "数量核对", 3400, 10500
    if re.search(
        r"跨章|时间线|先后|矛盾|对比|汇总|梳理|推理|经过|所有|哪些|线索|compare|timeline",
        question,
        re.IGNORECASE,
    ):
        return "综合分析", 6500, 18000
    if re.search(r"关系|为什么|如何|怎样|动机|原因|why|how", question, re.IGNORECASE):
        return "关系与原因", 3400, 10500
    return "事实查询", 2100, 7800
