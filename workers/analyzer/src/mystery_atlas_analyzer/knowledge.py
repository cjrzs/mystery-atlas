"""Build a typed, evidence-backed knowledge graph from a completed analysis."""

from collections import defaultdict
from hashlib import sha256
from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

from .clues import (
    normalize_comparable_text,
    project_clue_for_chapter,
)
from .contracts import CLUE_CATEGORY_LABELS, BookAnalysis
from .identities import key as name_key
from .identities import project
from .relations import RelationRecord


class GraphQuote(BaseModel):
    chapter: int
    excerpt: str
    start_char: int | None = None
    end_char: int | None = None
    page: int | None = None


class KnowledgeNode(BaseModel):
    category: str = "person"
    status: str = ""
    quotes: list[GraphQuote] = Field(default_factory=list)
    order: int = 0
    story_time: str = ""
    aliases: list[str] = Field(default_factory=list)
    clue_category: str = ""
    reasoning_value: str = ""
    lifecycle_stage: str = ""
    resolved_chapter: int | None = None
    lifecycle_history: list[dict[str, Any]] = Field(default_factory=list)
    id: str
    name: str
    role: str
    group: str
    first_chapter: int
    description: str


class KnowledgeEdge(BaseModel):
    id: str
    source: str
    target: str
    label: str
    kind: str
    status: Literal["confirmed", "inferred", "disputed"]
    first_chapter: int
    evidence: str
    records: list[RelationRecord] = Field(default_factory=list)


class KnowledgeGraph(BaseModel):
    work_slug: str
    through_chapter: int
    nodes: list[KnowledgeNode]
    edges: list[KnowledgeEdge]

    @model_validator(mode="after")
    def check_links(self):
        ids = {n.id for n in self.nodes}
        if len(ids) != len(self.nodes) or len({e.id for e in self.edges}) != len(self.edges):
            raise ValueError("duplicate graph identifier")
        if any(
            n.first_chapter > self.through_chapter
            or any(q.chapter > self.through_chapter for q in n.quotes)
            for n in self.nodes
        ):
            raise ValueError("node outside chapter horizon")
        if any(
            e.source not in ids
            or e.target not in ids
            or e.first_chapter > self.through_chapter
            or any(r.chapter > self.through_chapter for r in e.records)
            for e in self.edges
        ):
            raise ValueError("invalid graph edge")
        return self


ROLES = {
    "case": "案件",
    "identity": "身份",
    "suspect": "嫌疑人分析",
    "clue": "线索",
    "misdirection": "误导",
    "payoff": "伏笔回收",
    "event": "事件",
    "trick": "诡计",
    "deduction": "推论",
    "truth": "真相",
    "claim": "观点推论",
    "evidence": "原文证据",
}

_CLUE_ROLE_NAMES = dict(CLUE_CATEGORY_LABELS)


def uid(*parts):
    return "kg-" + sha256(repr(parts).encode()).hexdigest()[:24]


def _text_matches(target: str, candidate: str) -> bool:
    left = normalize_comparable_text(target)
    right = normalize_comparable_text(candidate)
    if not left or not right:
        return False
    if left == right:
        return True
    shorter, longer = (left, right) if len(left) <= len(right) else (right, left)
    return len(shorter) >= 4 and shorter in longer


def knowledge_graph(slug: str, horizon: int, report: BookAnalysis) -> KnowledgeGraph:
    nodes: dict[str, KnowledgeNode] = {}
    edges: dict[str, KnowledgeEdge] = {}
    names: dict[str, str] = {}
    cast = project(report.chapters, horizon, report.identity_links)
    event_nodes_by_quote: dict[str, set[str]] = defaultdict(set)
    event_node_ids: list[str] = []
    clue_nodes: list[tuple[str, Any, dict[str, Any], list[GraphQuote]]] = []

    full = horizon >= max(c.chapter_number for c in report.chapters)
    visible = sorted(
        (c for c in report.chapters if c.chapter_number <= horizon), key=lambda c: c.chapter_number
    )

    def quotes(citations, ceiling):
        return [
            GraphQuote(
                chapter=c.chapter,
                excerpt=c.excerpt,
                start_char=c.start_char,
                end_char=c.end_char,
                page=c.page,
            )
            for c in citations
            if c.verified and c.chapter <= ceiling
        ]

    def link(source, target, label, kind, status, chapter, refs, records=()):
        if source not in nodes or target not in nodes or source == target:
            return
        key = uid(source, target, label, kind)
        edges[key] = KnowledgeEdge(
            id=key,
            source=source,
            target=target,
            label=label,
            kind=kind,
            status=status if status in ("confirmed", "inferred") else "disputed",
            first_chapter=max(chapter, nodes[source].first_chapter, nodes[target].first_chapter),
            evidence=refs[0].excerpt if refs else "",
            records=list(records),
        )

    def person_id(name):
        return names.get(name_key(name))

    for canonical, person in cast.people.items():
        node_id = uid("person", canonical)
        refs = quotes(person.citations, horizon)
        nodes[node_id] = KnowledgeNode(
            id=node_id,
            name=person.name,
            role=person.role,
            group="person",
            first_chapter=person.first_chapter,
            description=person.description,
            quotes=refs[-6:],
            aliases=person.aliases,
            status="confirmed" if refs else "inferred",
        )
    for alias, canonical in cast.names.items():
        names[alias] = uid("person", name_key(canonical))

    def add(
        key,
        kind,
        title,
        detail,
        refs,
        status,
        people,
        chapter,
        order=0,
        story_time="",
        *,
        role_override: str = "",
        clue_category: str = "",
        reasoning_value: str = "",
        lifecycle_stage: str = "",
        resolved_chapter: int | None = None,
        lifecycle_history: list[dict[str, Any]] | None = None,
        allow_create_people: bool = True,
    ):
        if not refs:
            return
        nodes[key] = KnowledgeNode(
            id=key,
            name=title,
            role=role_override or ROLES[kind],
            group=kind,
            category=kind,
            description=detail,
            status=status,
            first_chapter=chapter,
            quotes=refs,
            order=order,
            story_time=story_time,
            clue_category=clue_category,
            reasoning_value=reasoning_value,
            lifecycle_stage=lifecycle_stage,
            resolved_chapter=resolved_chapter,
            lifecycle_history=list(lifecycle_history or []),
        )
        for name in people:
            source = person_id(name)
            if (
                not source
                and allow_create_people
                and full
                and name.strip()
                and name_key(name) not in cast.blocked
            ):
                source = uid("person", name_key(name))
                names[name_key(name)] = source
                nodes[source] = KnowledgeNode(
                    id=source,
                    name=name,
                    role="相关人物",
                    group="person",
                    first_chapter=chapter,
                    description="",
                    quotes=refs,
                    status="inferred",
                )
            link(source, key, "涉及", "involves", status, chapter, refs)

    def ensure_evidence_node(ref: GraphQuote) -> str:
        quote_id = uid("excerpt", ref.chapter, ref.excerpt)
        if quote_id not in nodes:
            add(
                quote_id,
                "evidence",
                f"第{ref.chapter}章 · {ref.excerpt[:18]}",
                ref.excerpt,
                [ref],
                "confirmed",
                [],
                ref.chapter,
                allow_create_people=False,
            )
        return quote_id

    for rel in cast.relations:
        refs = quotes(rel.citations, horizon)
        link(
            person_id(rel.source),
            person_id(rel.target),
            rel.label,
            rel.kind,
            rel.status if refs else "inferred",
            rel.first_chapter,
            refs,
            rel.records,
        )

    for ch in visible:
        n = ch.chapter_number
        # Only use observations from chapters already visible. Link literal mentions.
        for item in ch.evidence:
            refs = quotes([item.citation], n)
            mentioned = [
                name
                for p in ch.people
                for name in (p.name, *p.aliases)
                if name and name in item.citation.excerpt and person_id(name) == person_id(p.name)
            ]
            add(
                uid("excerpt", n, item.citation.excerpt),
                "evidence",
                item.title,
                item.summary,
                refs,
                item.status,
                mentioned,
                n,
                allow_create_people=False,
            )
        for event in ch.events:
            refs = quotes(event.citations, n)
            if event.chapter > n or len(refs) != len(event.citations):
                continue
            mentioned = [
                name
                for p in ch.people
                for name in (p.name, *p.aliases)
                if name
                and person_id(name) == person_id(p.name)
                and any(name in r.excerpt for r in refs)
            ]
            event_id = uid("event", n, event.summary)
            add(
                event_id,
                "event",
                event.summary[:22],
                event.summary,
                refs,
                "inferred",
                mentioned,
                n,
                story_time=event.story_time,
                allow_create_people=False,
            )
            if event_id in nodes:
                event_node_ids.append(event_id)
                for ref in refs:
                    event_nodes_by_quote[uid("excerpt", ref.chapter, ref.excerpt)].add(event_id)

    # Emit chapter-horizon-safe investigative clue nodes separated from raw evidence nodes.
    for clue in report.clues:
        projected = project_clue_for_chapter(clue, horizon, full_book=full)
        if projected is None:
            continue
        refs = quotes(clue.citations, horizon)
        if not refs:
            continue
        clue_key = uid("clue", clue.clue_id or clue.title, clue.first_chapter)
        add(
            clue_key,
            "clue",
            clue.title,
            clue.summary,
            refs,
            projected["status"],
            clue.related_people,
            clue.first_chapter,
            role_override=_CLUE_ROLE_NAMES.get(clue.category, "线索"),
            clue_category=clue.category,
            reasoning_value=clue.reasoning_value,
            lifecycle_stage=projected["lifecycle_stage"],
            resolved_chapter=projected["resolved_chapter"],
            lifecycle_history=projected["lifecycle_history"],
            allow_create_people=False,
        )
        if clue_key not in nodes:
            continue
        clue_nodes.append((clue_key, clue, projected, refs))

        for ref in refs:
            quote_id = ensure_evidence_node(ref)
            link(quote_id, clue_key, "原文依据", "citation", projected["status"], ref.chapter, [ref])
            for event_id in event_nodes_by_quote.get(quote_id, set()):
                link(clue_key, event_id, "关联事件", "related_event", projected["status"], ref.chapter, [ref])

        for related_event in clue.related_events:
            for event_id in event_node_ids:
                event_node = nodes[event_id]
                if _text_matches(related_event, event_node.description) or _text_matches(
                    related_event, event_node.name
                ):
                    link(
                        clue_key,
                        event_id,
                        "关联事件",
                        "related_event",
                        projected["status"],
                        max(clue.first_chapter, event_node.first_chapter),
                        refs,
                    )

    if full:
        titles: dict[str, list[str]] = defaultdict(list)
        case_node_ids: list[str] = []
        inference_node_ids: list[str] = []

        for i, f in enumerate(report.investigation):
            refs = quotes(f.citations, horizon)
            if not refs or len(refs) != len(f.citations):
                continue
            key = uid("case", i, f.title)
            titles[f.title].append(key)
            add(
                key,
                f.kind,
                f.title,
                f.detail + ("\n\n复查意见 · " + f.review_note if f.review_note else ""),
                refs,
                f.status,
                f.people,
                min(r.chapter for r in refs),
                f.order,
                f.story_time,
            )
            if key in nodes:
                if f.kind == "case":
                    case_node_ids.append(key)
                elif f.kind in {"deduction", "truth", "trick", "suspect", "payoff"}:
                    inference_node_ids.append(key)
            for ref in refs:
                quote_id = ensure_evidence_node(ref)
                link(quote_id, key, "引证", "citation", f.status, ref.chapter, [ref])

        roots = list(case_node_ids)
        for i, f in enumerate(report.investigation):
            target = uid("case", i, f.title)
            if target not in nodes:
                continue
            if len(roots) == 1 and f.kind in {
                "trick",
                "truth",
                "suspect",
                "deduction",
                "clue",
                "payoff",
                "misdirection",
            }:
                link(
                    roots[0],
                    target,
                    ROLES[f.kind],
                    "case_link",
                    f.status,
                    nodes[target].first_chapter,
                    nodes[target].quotes,
                )
            for title in f.premises:
                if len(titles[title]) == 1:
                    src = titles[title][0]
                    status = max(
                        (f.status, nodes[src].status),
                        key=("confirmed", "inferred", "uncertain").index,
                    )
                    link(
                        src,
                        target,
                        "回收" if f.kind == "payoff" else "依据",
                        "premise",
                        status,
                        nodes[target].first_chapter,
                        nodes[src].quotes,
                    )

        # Ensure historical v1/v2 reports without investigation cases still expose case & audited claim nodes for clue linkage.
        if clue_nodes:
            if not case_node_ids and report.synthesis.mysteries:
                fallback_refs = [
                    ref
                    for _, _, _, refs in clue_nodes
                    for ref in refs
                ][:1]
                for idx, mystery in enumerate(report.synthesis.mysteries[:12]):
                    case_key = uid("mystery-case", idx, mystery)
                    if fallback_refs:
                        add(
                            case_key,
                            "case",
                            mystery[:40],
                            mystery,
                            fallback_refs,
                            "inferred",
                            [],
                            fallback_refs[0].chapter,
                            allow_create_people=False,
                        )
                        if case_key in nodes:
                            case_node_ids.append(case_key)

            claim_node_ids: list[str] = []
            for idx, claim in enumerate(report.reconciliation.final_claims):
                refs = quotes(claim.citations, horizon)
                if not refs:
                    continue
                claim_key = uid("claim", idx, claim.statement)
                add(
                    claim_key,
                    "claim",
                    claim.statement[:36],
                    claim.statement,
                    refs,
                    claim.status,
                    [],
                    min(claim.introduced_chapter, *(r.chapter for r in refs)),
                    allow_create_people=False,
                )
                if claim_key in nodes:
                    claim_node_ids.append(claim_key)
                    for ref in refs:
                        quote_id = ensure_evidence_node(ref)
                        link(quote_id, claim_key, "引证", "citation", claim.status, ref.chapter, [ref])

            target_inferences = [*inference_node_ids, *claim_node_ids]
            for clue_key, clue, projected, refs in clue_nodes:
                clue_quote_ids = {uid("excerpt", r.chapter, r.excerpt) for r in refs}
                linked_case = False
                for case_ref in clue.related_cases:
                    for case_id in case_node_ids:
                        case_node = nodes[case_id]
                        if _text_matches(case_ref, case_node.name) or _text_matches(
                            case_ref, case_node.description
                        ):
                            link(
                                case_id,
                                clue_key,
                                _CLUE_ROLE_NAMES.get(clue.category, "线索"),
                                "case_link",
                                projected["status"],
                                max(case_node.first_chapter, clue.first_chapter),
                                refs,
                            )
                            linked_case = True
                if not linked_case and len(case_node_ids) == 1:
                    case_id = case_node_ids[0]
                    link(
                        case_id,
                        clue_key,
                        _CLUE_ROLE_NAMES.get(clue.category, "线索"),
                        "case_link",
                        projected["status"],
                        max(nodes[case_id].first_chapter, clue.first_chapter),
                        refs,
                    )

                is_negative = projected["lifecycle_stage"] == "refuted" or clue.category in {
                    "misdirection",
                    "contradiction",
                }
                edge_kind = "contradicts" if is_negative else "supports"
                edge_label = "反驳推论" if is_negative else "支撑推论"
                for inf_id in target_inferences:
                    inf_node = nodes[inf_id]
                    matched = any(
                        _text_matches(claim_ref, inf_node.name)
                        or _text_matches(claim_ref, inf_node.description)
                        for claim_ref in clue.related_claims
                    )
                    if not matched:
                        inf_quote_ids = {uid("excerpt", r.chapter, r.excerpt) for r in inf_node.quotes}
                        matched = bool(clue_quote_ids & inf_quote_ids)
                    if matched:
                        link(
                            clue_key,
                            inf_id,
                            edge_label,
                            edge_kind,
                            projected["status"],
                            max(clue.first_chapter, inf_node.first_chapter),
                            refs,
                        )

    return KnowledgeGraph(
        work_slug=slug,
        through_chapter=horizon,
        nodes=list(nodes.values()),
        edges=list(edges.values()),
    )
