"""Independent investigative clue extraction, classification, and lifecycle tracking."""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from .adaptive import run_adaptive_synthesis
from .contracts import (
    AnalysisCheckpoint,
    BookAnalysis,
    BookSynthesis,
    CaseFact,
    ChapterAnalysis,
    ClueCandidateDecision,
    ClueExtractionResult,
    ClueFinding,
    ClueLifecycleStage,
    ClueLifecycleStep,
    EvidenceFinding,
    ModelAdapter,
    ReconciliationResult,
    SourceCitation,
)

CLUE_ENGINE_VERSION = "2.1.0"
DEFAULT_CLUE_BATCH_CHARS = 120_000

_GENERIC_CITATION_TITLE_RE = re.compile(
    r"^\s*(?:"
    r"第\s*\d+\s*章原文依据"
    r"|Source\s+support\s+in\s+chapter\s+\d+"
    r"|Verified\s+support\s+for\s+synthesized\s+claim\s+in\s+chapter\s+\d+"
    r")\s*$",
    re.IGNORECASE,
)

_QUOTE_CHARS_RE = re.compile(r'[\s"“”‘’\'`「」『』《》【】（）()，,。.!！?？:：;；—\-·•]+')

_STAGE_ORDER: dict[ClueLifecycleStage, int] = {
    "discovered": 0,
    "suspected": 1,
    "verified": 2,
    "refuted": 3,
    "resolved": 4,
}

CLUE_EXTRACTION_SYSTEM = """你是专业推理小说线索档案编辑。你的任务是从已提取的章节材料与核验原文中，独立提炼真正具备推理价值的「案件线索」，把底层原文依据与推理线索严格区分开。

核心原则：
1. 严格区分「原文依据」与「推理线索」：普通人物外貌描写、日常寒暄、没有案件或推理价值的叙述，直接丢弃，不要生成线索。
2. 禁止复刻原文：每条线索的 title 和 summary 必须用凝练的简体中文概括信息要点，严禁直接复制或照搬原句 excerpt。
3. 明确推理价值并严守防剧透：title、summary 和 reasoning_value 必须严格站在 first_chapter 当时的阅读视角书写，只能描述该章已出现的信息以及为何值得关注，禁止在 title / summary / reasoning_value 中提及更晚章节号、后续反转或结局真相。
4. 精准分类：category 只能从以下 9 类中选择最贴切的一项：
   - key_clue（关键线索）
   - misdirection（误导线索）
   - foreshadowing（伏笔）
   - contradiction（矛盾点）
   - alibi（不在场证明）
   - physical_evidence（物证）
   - testimony（证词）
   - character_background（人物背景）
   - motive_opportunity（动机与机会）
5. 完整生命周期：lifecycle_history 按章节先后记录该线索的演变阶段，阶段仅限 discovered（发现）、suspected（怀疑/待验证）、verified（验证）、refuted（推翻）、resolved（回收）。
   - 必须包含在首次出现章节的 discovered 记录；
   - 后续的怀疑、反转、推翻或伏笔回收只写在对应更晚章节的 lifecycle_history 节点中，并在 note 中简述变化原因。
   - 不要仅仅因为原文存在这句话就把初始状态标成 confirmed；尚未被实证或回收的线索应保持 discovered/suspected 与 uncertain/inferred。
6. 严格引文绑定：evidence_ids 必须从输入给出的 evidence_catalog 中选择 1 到 6 个真实 ID，按章节先后排列，第一个应对应首次发现章节；伏笔、矛盾或被推翻的线索可同时附上回收/反转章节的 ID。严禁编造任何 evidence_id。
7. 知识图谱关联：related_people、related_events、related_cases、related_claims 尽量使用输入中已给出的人名、事件摘要、案件/谜题标题或推论标题，便于与知识图谱精准连接。
8. 宁缺毋滥：按章节范围提炼约 10 到 25 条高价值推理线索，避免重复条目和无推理意义的普通叙事句；若本批材料没有值得进入线索板的推理线索，返回空列表。只输出结构化 JSON，不要附加解释。"""


def normalize_comparable_text(value: str) -> str:
    return _QUOTE_CHARS_RE.sub("", value or "").casefold()


def is_generic_citation_title(title: str) -> bool:
    return bool(_GENERIC_CITATION_TITLE_RE.match(title or ""))


def is_verbatim_excerpt_copy(summary: str, excerpt: str) -> bool:
    norm_summary = normalize_comparable_text(summary)
    norm_excerpt = normalize_comparable_text(excerpt)
    if not norm_summary or not norm_excerpt:
        return False
    return norm_summary == norm_excerpt


def is_clue_lifecycle(lifecycle: Any) -> bool:
    return isinstance(lifecycle, dict) and lifecycle.get("role") == "clue"


def is_raw_citation_evidence(
    *,
    title: str,
    summary: str,
    source_type: str,
    excerpt: str,
    lifecycle: Any = None,
) -> bool:
    """Return True when an evidence record is a low-level citation anchor rather than a clue."""
    if is_clue_lifecycle(lifecycle):
        return False
    if isinstance(lifecycle, dict) and lifecycle.get("role") == "citation":
        return True
    normalized_type = (source_type or "").strip().casefold()
    if normalized_type == "citation":
        return True
    if is_generic_citation_title(title):
        return True
    if is_verbatim_excerpt_copy(summary, excerpt):
        return True
    return False


def citation_id_for(citation: SourceCitation) -> str:
    raw = "|".join(
        [
            str(citation.chapter),
            str(citation.start_char),
            str(citation.end_char),
            "".join(citation.excerpt.split()).casefold(),
        ]
    )
    return f"ev-{hashlib.sha256(raw.encode('utf-8')).hexdigest()[:16]}"


def clue_id_for(first_chapter: int, category: str, title: str, primary_citation: SourceCitation) -> str:
    raw = "|".join(
        [
            str(first_chapter),
            category.strip().casefold(),
            normalize_comparable_text(title),
            citation_id_for(primary_citation),
        ]
    )
    return f"clue-{hashlib.sha256(raw.encode('utf-8')).hexdigest()[:16]}"


def derive_status_for_stage(
    stage: ClueLifecycleStage,
    category: str,
    declared_status: str = "uncertain",
) -> str:
    if stage in ("verified", "resolved"):
        return "confirmed"
    if stage == "refuted":
        return "disputed"
    if stage == "suspected":
        if declared_status == "disputed" or category == "contradiction":
            return "disputed"
        return "inferred"
    # stage == "discovered": never blindly mark confirmed merely because the quote exists.
    if category == "contradiction" or declared_status == "disputed":
        return "disputed"
    if declared_status == "inferred":
        return "inferred"
    return "uncertain"


def _clean_history(
    steps: list[ClueLifecycleStep],
    *,
    first_chapter: int,
    max_chapter: int,
    declared_stage: ClueLifecycleStage,
    resolved_chapter: int | None,
) -> tuple[list[ClueLifecycleStep], ClueLifecycleStage, int | None]:
    normalized: list[ClueLifecycleStep] = []
    for step in steps:
        chapter = max(first_chapter, min(step.chapter, max_chapter))
        normalized.append(
            ClueLifecycleStep(
                stage=step.stage,
                chapter=chapter,
                note=" ".join(step.note.split())[:300],
            )
        )
    normalized.sort(key=lambda item: (item.chapter, _STAGE_ORDER.get(item.stage, 0)))

    if not normalized or normalized[0].stage != "discovered":
        normalized.insert(
            0,
            ClueLifecycleStep(
                stage="discovered",
                chapter=first_chapter,
                note="首次出现该线索",
            ),
        )
    elif normalized[0].chapter > first_chapter:
        normalized[0] = normalized[0].model_copy(update={"chapter": first_chapter})

    # Ensure terminal stage declared by model is represented if missing.
    if declared_stage != "discovered" and all(s.stage != declared_stage for s in normalized):
        target_chapter = (
            max(first_chapter, min(resolved_chapter, max_chapter))
            if resolved_chapter is not None
            else max(s.chapter for s in normalized)
        )
        normalized.append(
            ClueLifecycleStep(
                stage=declared_stage,
                chapter=target_chapter,
                note="",
            )
        )
        normalized.sort(key=lambda item: (item.chapter, _STAGE_ORDER.get(item.stage, 0)))

    deduped: list[ClueLifecycleStep] = []
    for step in normalized:
        if deduped and deduped[-1].stage == step.stage and deduped[-1].chapter == step.chapter:
            if len(step.note) > len(deduped[-1].note):
                deduped[-1] = step
            continue
        deduped.append(step)

    final_stage = deduped[-1].stage
    derived_resolved: int | None = None
    for step in reversed(deduped):
        if step.stage in ("verified", "refuted", "resolved"):
            derived_resolved = step.chapter
            break
    if derived_resolved is None and resolved_chapter is not None and final_stage in (
        "verified",
        "refuted",
        "resolved",
    ):
        derived_resolved = max(first_chapter, min(resolved_chapter, max_chapter))
    return deduped, final_stage, derived_resolved


def project_clue_for_chapter(
    clue: ClueFinding | dict[str, Any],
    through_chapter: int,
    *,
    visible_people: set[str] | None = None,
    full_book: bool = False,
) -> dict[str, Any] | None:
    """Project a clue onto a reader's chapter horizon without leaking future revelations."""
    if isinstance(clue, ClueFinding):
        first_chapter = clue.first_chapter
        category = clue.category
        declared_status = clue.status
        history_raw = [step.model_dump(mode="json") for step in clue.lifecycle_history]
        citations_raw = [c.model_dump(mode="json") for c in clue.citations]
        related_people = list(clue.related_people)
        related_events = list(clue.related_events)
        related_cases = list(clue.related_cases)
        related_claims = list(clue.related_claims)
        reasoning_value = clue.reasoning_value
        lifecycle_stage_default = clue.lifecycle_stage
        resolved_default = clue.resolved_chapter
    else:
        first_chapter = int(clue.get("first_chapter", 1))
        category = str(clue.get("category") or clue.get("source_type") or "key_clue")
        declared_status = str(clue.get("status") or "uncertain")
        history_raw = list(clue.get("lifecycle_history") or [])
        citations_raw = list(clue.get("citations") or [])
        related_people = list(clue.get("related_people") or [])
        related_events = list(clue.get("related_events") or [])
        related_cases = list(clue.get("related_cases") or [])
        related_claims = list(clue.get("related_claims") or [])
        reasoning_value = str(clue.get("reasoning_value") or "")
        lifecycle_stage_default = str(clue.get("lifecycle_stage") or "discovered")
        resolved_default = clue.get("resolved_chapter")

    if first_chapter > through_chapter:
        return None

    visible_citations = [
        c
        for c in citations_raw
        if isinstance(c, dict)
        and isinstance(c.get("chapter"), int)
        and c["chapter"] <= through_chapter
        and c.get("verified", True)
    ]

    visible_history = [
        {
            "stage": str(step.get("stage") or "discovered"),
            "chapter": int(step["chapter"]),
            "note": str(step.get("note") or ""),
        }
        for step in history_raw
        if isinstance(step, dict)
        and isinstance(step.get("chapter"), int)
        and step["chapter"] <= through_chapter
    ]
    visible_history.sort(
        key=lambda item: (item["chapter"], _STAGE_ORDER.get(item["stage"], 0))  # type: ignore[arg-type]
    )

    if visible_history:
        stage = visible_history[-1]["stage"]
    else:
        stage = (
            lifecycle_stage_default
            if resolved_default is None or int(resolved_default) <= through_chapter
            else "discovered"
        )
    if stage not in _STAGE_ORDER:
        stage = "discovered"

    visible_resolved: int | None = None
    for step in reversed(visible_history):
        if step["stage"] in ("verified", "refuted", "resolved"):
            visible_resolved = step["chapter"]
            break
    if (
        visible_resolved is None
        and isinstance(resolved_default, int)
        and resolved_default <= through_chapter
        and stage in ("verified", "refuted", "resolved")
    ):
        visible_resolved = resolved_default

    projected_status = derive_status_for_stage(
        stage,  # type: ignore[arg-type]
        category,
        declared_status=declared_status,
    )

    if visible_people is not None:
        visible_people_cf = {name.strip().casefold() for name in visible_people if name.strip()}
        filtered_people = [
            name for name in related_people if name.strip().casefold() in visible_people_cf
        ]
    else:
        filtered_people = list(related_people)

    return {
        "category": category,
        "status": projected_status,
        "lifecycle_stage": stage,
        "resolved_chapter": visible_resolved,
        "reasoning_value": reasoning_value,
        "related_people": filtered_people,
        "related_events": related_events if full_book else [],
        "related_cases": related_cases if full_book else [],
        "related_claims": related_claims if full_book else [],
        "lifecycle_history": visible_history,
        "citations": visible_citations,
    }


def collect_verified_catalog(
    chapters: list[ChapterAnalysis],
    *,
    synthesis: BookSynthesis | None = None,
    reconciliation: ReconciliationResult | None = None,
    investigation: list[CaseFact] | None = None,
    evidence_index: list[EvidenceFinding] | None = None,
) -> dict[str, SourceCitation]:
    catalog: dict[str, SourceCitation] = {}

    def register(citations: list[SourceCitation]) -> None:
        for citation in citations:
            if citation.verified and citation.excerpt.strip():
                catalog.setdefault(citation_id_for(citation), citation)

    for item in evidence_index or []:
        register([item.citation])
    for chapter in chapters:
        for ev in chapter.evidence:
            register([ev.citation])
        for person in chapter.people:
            register(person.citations)
        for relation in chapter.relations:
            register(relation.citations)
        for event in chapter.events:
            register(event.citations)
        for claim in chapter.claims:
            register(claim.citations)
    if synthesis:
        for event in synthesis.timeline:
            register(event.citations)
        for claim in synthesis.claims:
            register(claim.citations)
    if reconciliation:
        for claim in reconciliation.final_claims:
            register(claim.citations)
    for fact in investigation or []:
        register(fact.citations)
    return catalog


def _chapter_bundle(
    chapter: ChapterAnalysis,
    catalog_ids: set[str],
) -> dict[str, Any]:
    def ids_for(citations: list[SourceCitation]) -> list[str]:
        result: list[str] = []
        for c in citations:
            if not c.verified:
                continue
            eid = citation_id_for(c)
            if eid in catalog_ids and eid not in result:
                result.append(eid)
        return result

    return {
        "chapter": chapter.chapter_number,
        "title": chapter.chapter_title,
        "summary": chapter.summary,
        "people": [
            {
                "name": p.name,
                "aliases": p.aliases,
                "role": p.role,
                "evidence_ids": ids_for(p.citations),
            }
            for p in chapter.people
        ],
        "relations": [
            {
                "source": r.source,
                "target": r.target,
                "label": r.label,
                "kind": r.kind,
                "evidence_ids": ids_for(r.citations),
            }
            for r in chapter.relations
        ],
        "events": [
            {
                "summary": e.summary,
                "story_time": e.story_time,
                "evidence_ids": ids_for(e.citations),
            }
            for e in chapter.events
        ],
        "observations": [
            {
                "title": ev.title,
                "summary": ev.summary,
                "source_type": ev.source_type,
                "evidence_ids": ids_for([ev.citation]),
            }
            for ev in chapter.evidence
            if ids_for([ev.citation])
        ],
        "claims": [
            {
                "statement": cl.statement,
                "kind": cl.kind,
                "status": cl.status,
                "evidence_ids": ids_for(cl.citations),
            }
            for cl in chapter.claims
            if ids_for(cl.citations)
        ],
    }


def _book_context(
    synthesis: BookSynthesis | None,
    reconciliation: ReconciliationResult | None,
    investigation: list[CaseFact],
    catalog_ids: set[str],
) -> dict[str, Any]:
    def ids_for(citations: list[SourceCitation]) -> list[str]:
        return list(
            dict.fromkeys(
                eid
                for c in citations
                if c.verified
                for eid in [citation_id_for(c)]
                if eid in catalog_ids
            )
        )

    cases = list(synthesis.mysteries[:20]) if synthesis else []
    for fact in investigation:
        if fact.kind == "case" and fact.title not in cases:
            cases.append(fact.title)

    return {
        "mysteries_and_cases": cases[:25],
        "contradictions": (
            list(dict.fromkeys([*(synthesis.contradictions if synthesis else []), *(reconciliation.contradictions if reconciliation else [])]))[:25]
        ),
        "foreshadowing": list(synthesis.foreshadowing[:25]) if synthesis else [],
        "final_claims": [
            {
                "statement": cl.statement,
                "status": cl.status,
                "introduced_chapter": cl.introduced_chapter,
                "resolved_chapter": cl.resolved_chapter,
                "evidence_ids": ids_for(cl.citations),
            }
            for cl in (reconciliation.final_claims if reconciliation else [])[:40]
        ],
        "unsupported_claims": (
            list(reconciliation.unsupported_claims[:30]) if reconciliation else []
        ),
        "investigation_facts": [
            {
                "kind": fact.kind,
                "title": fact.title,
                "detail": fact.detail,
                "people": fact.people,
                "status": fact.status,
                "evidence_ids": ids_for(fact.citations),
            }
            for fact in investigation[:40]
        ],
    }


def _prompt_for_batch(
    batch: list[dict[str, Any]],
    context: dict[str, Any],
    catalog: dict[str, SourceCitation],
) -> str:
    referenced_ids: set[str] = set()
    for ch in batch:
        for group_key in ("people", "relations", "events", "observations", "claims"):
            for item in ch.get(group_key, []):
                referenced_ids.update(item.get("evidence_ids", []))
    for item in context.get("final_claims", []):
        referenced_ids.update(item.get("evidence_ids", []))
    for item in context.get("investigation_facts", []):
        referenced_ids.update(item.get("evidence_ids", []))

    chapter_numbers = [ch["chapter"] for ch in batch]
    evidence_catalog = [
        {
            "evidence_id": eid,
            "chapter": catalog[eid].chapter,
            "excerpt": catalog[eid].excerpt,
        }
        for eid in sorted(
            referenced_ids,
            key=lambda key: (catalog[key].chapter, catalog[key].start_char or 0, key),
        )
        if eid in catalog
    ]
    payload = {
        "target_chapters": chapter_numbers,
        "chapters": batch,
        "book_context": context,
        "evidence_catalog": evidence_catalog,
    }
    return (
        "请只为 target_chapters 中首次出现的推理线索生成结构化条目（可引用 book_context 中的后期章节 "
        "evidence_id 来记录伏笔回收、验证或推翻的生命周期节点）。\n\n"
        + json.dumps(payload, ensure_ascii=False)
    )


def _batch_key(batch: list[dict[str, Any]]) -> str:
    raw = "|".join(str(ch["chapter"]) for ch in batch)
    return f"clue-batch-{hashlib.sha256(raw.encode('utf-8')).hexdigest()[:16]}"


def _split_bundles_by_size(
    bundles: list[dict[str, Any]],
    context: dict[str, Any],
    catalog: dict[str, SourceCitation],
    max_batch_chars: int,
) -> list[list[dict[str, Any]]]:
    if len(bundles) <= 1 or len(_prompt_for_batch(bundles, context, catalog)) <= max_batch_chars:
        return [bundles]
    mid = len(bundles) // 2
    return [
        *_split_bundles_by_size(bundles[:mid], context, catalog, max_batch_chars),
        *_split_bundles_by_size(bundles[mid:], context, catalog, max_batch_chars),
    ]


def _materialize_clues(
    candidates: list[ClueCandidateDecision],
    catalog: dict[str, SourceCitation],
    *,
    max_chapter: int,
) -> list[ClueFinding]:
    materialized: list[ClueFinding] = []
    seen_keys: dict[tuple[str, str], int] = {}

    for candidate in candidates:
        title = " ".join(candidate.title.split())[:120]
        summary = " ".join(candidate.summary.split())[:600]
        reasoning_value = " ".join(candidate.reasoning_value.split())[:400]
        if not title or not summary or not reasoning_value:
            continue
        if is_generic_citation_title(title):
            continue

        citations = [
            catalog[eid]
            for eid in dict.fromkeys(candidate.evidence_ids)
            if eid in catalog and catalog[eid].verified
        ]
        if not citations:
            continue
        citations.sort(key=lambda item: (item.chapter, item.start_char or 0))
        citations = citations[:8]

        if any(is_verbatim_excerpt_copy(summary, ref.excerpt) for ref in citations):
            continue

        first_chapter = min(ref.chapter for ref in citations)
        history, stage, resolved_chapter = _clean_history(
            candidate.lifecycle_history,
            first_chapter=first_chapter,
            max_chapter=max_chapter,
            declared_stage=candidate.lifecycle_stage,
            resolved_chapter=candidate.resolved_chapter,
        )
        status = derive_status_for_stage(stage, candidate.category, candidate.status)
        primary = citations[0]
        clue_id = clue_id_for(first_chapter, candidate.category, title, primary)

        finding = ClueFinding(
            clue_id=clue_id,
            title=title,
            summary=summary,
            reasoning_value=reasoning_value,
            category=candidate.category,
            status=status,  # type: ignore[arg-type]
            lifecycle_stage=stage,
            first_chapter=first_chapter,
            resolved_chapter=resolved_chapter,
            related_people=list(dict.fromkeys(p.strip() for p in candidate.related_people if p.strip()))[:12],
            related_events=list(dict.fromkeys(e.strip() for e in candidate.related_events if e.strip()))[:8],
            related_cases=list(dict.fromkeys(c.strip() for c in candidate.related_cases if c.strip()))[:6],
            related_claims=list(dict.fromkeys(c.strip() for c in candidate.related_claims if c.strip()))[:8],
            lifecycle_history=history,
            citations=citations,
        )

        dedupe_key = (candidate.category, normalize_comparable_text(title))
        existing_idx = seen_keys.get(dedupe_key)
        if existing_idx is None:
            seen_keys[dedupe_key] = len(materialized)
            materialized.append(finding)
        else:
            prev = materialized[existing_idx]
            merged_citations = list(
                {citation_id_for(c): c for c in [*prev.citations, *finding.citations]}.values()
            )
            merged_citations.sort(key=lambda item: (item.chapter, item.start_char or 0))
            merged_first = min(prev.first_chapter, finding.first_chapter)
            merged_history, merged_stage, merged_resolved = _clean_history(
                [*prev.lifecycle_history, *finding.lifecycle_history],
                first_chapter=merged_first,
                max_chapter=max_chapter,
                declared_stage=finding.lifecycle_stage
                if _STAGE_ORDER[finding.lifecycle_stage] >= _STAGE_ORDER[prev.lifecycle_stage]
                else prev.lifecycle_stage,
                resolved_chapter=finding.resolved_chapter or prev.resolved_chapter,
            )
            materialized[existing_idx] = prev.model_copy(
                update={
                    "first_chapter": merged_first,
                    "resolved_chapter": merged_resolved,
                    "lifecycle_stage": merged_stage,
                    "status": derive_status_for_stage(merged_stage, prev.category, prev.status),
                    "related_people": list(dict.fromkeys([*prev.related_people, *finding.related_people]))[:12],
                    "related_events": list(dict.fromkeys([*prev.related_events, *finding.related_events]))[:8],
                    "related_cases": list(dict.fromkeys([*prev.related_cases, *finding.related_cases]))[:6],
                    "related_claims": list(dict.fromkeys([*prev.related_claims, *finding.related_claims]))[:8],
                    "lifecycle_history": merged_history,
                    "citations": merged_citations[:8],
                }
            )

    materialized.sort(key=lambda item: (item.first_chapter, item.category, item.title))
    return materialized


def extract_clues(
    *,
    chapters: list[ChapterAnalysis],
    synthesis: BookSynthesis | None,
    reconciliation: ReconciliationResult | None,
    investigation: list[CaseFact],
    evidence_index: list[EvidenceFinding],
    adapter: ModelAdapter,
    model: str,
    checkpoint: AnalysisCheckpoint | None = None,
    save: Callable[..., None] | None = None,
    max_batch_chars: int = DEFAULT_CLUE_BATCH_CHARS,
    max_concurrency: int = 1,
) -> list[ClueFinding]:
    """Independently distill investigative clues with category, reasoning value, and lifecycle."""
    if not chapters:
        return []
    if checkpoint is not None and checkpoint.clues is not None:
        return list(checkpoint.clues)

    catalog = collect_verified_catalog(
        chapters,
        synthesis=synthesis,
        reconciliation=reconciliation,
        investigation=investigation,
        evidence_index=evidence_index,
    )
    if not catalog:
        return []

    catalog_ids = set(catalog)
    ordered_chapters = sorted(chapters, key=lambda ch: ch.chapter_number)
    max_chapter = max(ch.chapter_number for ch in ordered_chapters)
    bundles = [_chapter_bundle(ch, catalog_ids) for ch in ordered_chapters]
    context = _book_context(synthesis, reconciliation, investigation, catalog_ids)

    cached_batches = dict(checkpoint.clue_batches) if checkpoint is not None else {}
    split_keys = set(checkpoint.clue_splits) if checkpoint is not None else set()

    def save_batch(key: str, result: ClueExtractionResult) -> None:
        cached_batches[key] = result
        if save is not None:
            save(clue_batches=dict(cached_batches))

    def save_split(key: str) -> None:
        split_keys.add(key)
        if save is not None:
            save(clue_splits=set(split_keys))

    def generate(batch: list[dict[str, Any]]) -> ClueExtractionResult:
        return adapter.generate(
            task="clue_extraction",
            system=CLUE_EXTRACTION_SYSTEM,
            prompt=_prompt_for_batch(batch, context, catalog),
            response_model=ClueExtractionResult,
            model=model,
            temperature=0.1,
        )

    def combine(results: list[ClueExtractionResult]) -> ClueExtractionResult:
        return ClueExtractionResult(
            clues=[item for result in results for item in result.clues]
        )

    effective_batch_chars = max(max_batch_chars, DEFAULT_CLUE_BATCH_CHARS)
    leaf_batches = _split_bundles_by_size(bundles, context, catalog, effective_batch_chars)

    def run_batch(batch: list[dict[str, Any]]) -> ClueExtractionResult:
        return run_adaptive_synthesis(
            batch,
            task="clue_extraction",
            generate=generate,
            can_split=lambda items: len(items) > 1,
            split=lambda items: [items[: len(items) // 2], items[len(items) // 2 :]],
            combine=combine,
            describe=lambda items: {
                "chapters": len(items),
                "first_chapter": items[0]["chapter"],
                "last_chapter": items[-1]["chapter"],
            },
            cache_key=_batch_key,
            cached=cached_batches,
            on_completed=save_batch,
            cache_combined=False,
            split_keys=split_keys,
            on_split_decided=save_split,
        )

    all_candidates: list[ClueCandidateDecision] = []
    if max_concurrency > 1 and len(leaf_batches) > 1:
        with ThreadPoolExecutor(
            max_workers=min(max_concurrency, len(leaf_batches)),
            thread_name_prefix="analysis-clues",
        ) as executor:
            for result in executor.map(run_batch, leaf_batches):
                all_candidates.extend(result.clues)
    else:
        for batch in leaf_batches:
            all_candidates.extend(run_batch(batch).clues)

    clues = _materialize_clues(all_candidates, catalog, max_chapter=max_chapter)
    if save is not None:
        save(clues=clues)
    return clues


def extract_clues_from_report(
    report: BookAnalysis,
    adapter: ModelAdapter,
    *,
    model: str,
    checkpoint: AnalysisCheckpoint | None = None,
    save: Callable[..., None] | None = None,
    max_batch_chars: int = DEFAULT_CLUE_BATCH_CHARS,
    max_concurrency: int = 1,
) -> list[ClueFinding]:
    """Reprocess clues from an already-completed BookAnalysis without re-reading the whole book."""
    return extract_clues(
        chapters=report.chapters,
        synthesis=report.synthesis,
        reconciliation=report.reconciliation,
        investigation=report.investigation,
        evidence_index=report.evidence_index,
        adapter=adapter,
        model=model,
        checkpoint=checkpoint,
        save=save,
        max_batch_chars=max_batch_chars,
        max_concurrency=max_concurrency,
    )
