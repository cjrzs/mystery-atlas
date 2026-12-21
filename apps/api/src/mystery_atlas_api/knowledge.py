"""Project one completed analysis into a chapter-safe graph."""

from collections import defaultdict
from hashlib import sha256

from mystery_atlas_analyzer.contracts import BookAnalysis
from pydantic import ValidationError
from sqlalchemy import select

from .models import AnalysisJob
from .schemas import GraphEdge, GraphNode, GraphQuote, GraphSnapshot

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
    "evidence": "原文证据",
}


def last_report(session, work_id):
    job = session.scalar(
        select(AnalysisJob)
        .where(
            AnalysisJob.work_id == work_id,
            AnalysisJob.status == "completed",
            AnalysisJob.track == "full",
        )
        .order_by(AnalysisJob.updated_at.desc()).limit(1)
    )
    if not job or not isinstance(job.result_summary, dict):
        return None
    try:
        report = BookAnalysis.model_validate(
            {k: v for k, v in job.result_summary.items() if k in BookAnalysis.model_fields}
        )
    except ValidationError:
        return None
    if report.work_id == work_id and report.edition_id == job.edition_id and report.chapters:
        return report
    return None


def uid(*parts):
    return "kg-" + sha256(repr(parts).encode()).hexdigest()[:24]


def knowledge_graph(slug, horizon, report):
    nodes, edges, names = {}, {}, {}
    aliases = defaultdict(set)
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

    def link(source, target, label, kind, status, chapter, refs):
        if source not in nodes or target not in nodes or source == target:
            return
        key = uid(source, target, label, kind)
        edges[key] = GraphEdge(
            id=key,
            source=source,
            target=target,
            label=label,
            kind=kind,
            status=status if status in ("confirmed", "inferred") else "disputed",
            first_chapter=max(chapter, nodes[source].first_chapter, nodes[target].first_chapter),
            evidence=refs[0].excerpt if refs else "",
        )

    def person_id(name):
        key = name.strip().casefold()
        matches = aliases.get(key, set())
        return names.get(key) or (next(iter(matches)) if len(matches) == 1 else None)

    for ch in visible:
        for person in ch.people:
            name = person.name.strip().casefold()
            if (
                not name
                or person.first_chapter > horizon
                or any(c.chapter > horizon for c in person.citations)
            ):
                continue
            key = names.setdefault(name, uid("person", name))
            refs = quotes(person.citations, ch.chapter_number)
            prev = nodes.get(key)
            for alias in person.aliases:
                aliases[alias.strip().casefold()].add(key)
            nodes[key] = GraphNode(
                id=key,
                name=person.name,
                role=person.role,
                group="person",
                first_chapter=prev.first_chapter if prev else ch.chapter_number,
                description=person.description,
                quotes=[*(prev.quotes if prev else []), *refs][-6:],
                aliases=list(dict.fromkeys([*(prev.aliases if prev else []), *person.aliases])),
                status="confirmed" if refs else "inferred",
            )

    def add(key, kind, title, detail, refs, status, people, chapter, order=0, story_time=""):
        if not refs:
            return
        nodes[key] = GraphNode(
            id=key,
            name=title,
            role=ROLES[kind],
            group=kind,
            category=kind,
            description=detail,
            status=status,
            first_chapter=chapter,
            quotes=refs,
            order=order,
            story_time=story_time,
        )
        for name in people:
            source = person_id(name)
            if not source and full and name.strip():
                source = uid("person", name.strip().casefold())
                names[name.strip().casefold()] = source
                nodes[source] = GraphNode(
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

    for ch in visible:
        n = ch.chapter_number
        for rel in ch.relations:
            refs = quotes(rel.citations, n)
            if rel.first_chapter > horizon or any(c.chapter > horizon for c in rel.citations):
                continue
            link(
                person_id(rel.source),
                person_id(rel.target),
                rel.label,
                rel.kind,
                rel.status if refs else "inferred",
                n,
                refs,
            )
        # Only use observations from chapters already visible. Link literal mentions.
        for item in ch.evidence:
            refs = quotes([item.citation], n)
            mentioned = [p.name for p in ch.people if p.name and p.name in item.citation.excerpt]
            add(
                uid("excerpt", n, item.citation.excerpt),
                "evidence",
                item.title,
                item.summary,
                refs,
                item.status,
                mentioned,
                n,
            )
        for event in ch.events:
            refs = quotes(event.citations, n)
            if event.chapter > n or len(refs) != len(event.citations):
                continue
            mentioned = [
                p.name for p in ch.people if p.name and any(p.name in r.excerpt for r in refs)
            ]
            add(
                uid("event", n, event.summary),
                "event",
                event.summary[:22],
                event.summary,
                refs,
                "inferred",
                mentioned,
                n,
                story_time=event.story_time,
            )
    if full:
        titles = defaultdict(list)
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
            for ref in refs:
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
                    )
                link(quote_id, key, "引证", "citation", f.status, ref.chapter, [ref])
        roots = [
            uid("case", i, f.title) for i, f in enumerate(report.investigation) if f.kind == "case"
        ]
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
    return GraphSnapshot(
        work_slug=slug,
        through_chapter=horizon,
        nodes=list(nodes.values()),
        edges=list(edges.values()),
    )
