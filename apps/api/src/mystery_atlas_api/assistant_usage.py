"""Context window sizing helpers for the reader assistant."""

import json
import re


def count(value) -> int:
    s = (
        value
        if isinstance(value, str)
        else json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    )
    return (len(s.encode("utf-8")) + 1) // 2


def plan(question: str, truth: bool) -> tuple[str, int, int]:
    if truth and re.search(
        r"复盘|全案|全过程|完整|全书|从头到尾|reconstruct|review", question, re.IGNORECASE
    ):
        return "全书复盘", 22000, 65000
    if truth:
        return "真相追问", 5600, 16000
    if re.search(
        r"讲了什么|说了什么|写了什么|什么故事|什么内容|主要内容|主要讲|剧情|梗概|大意|简介|概要|概览|故事线|主线|脉络|目前发生了什么|前几章|总结|概括|story|summary|summarize|plot|overview",
        question,
        re.IGNORECASE,
    ):
        return "剧情概览", 14000, 28000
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
