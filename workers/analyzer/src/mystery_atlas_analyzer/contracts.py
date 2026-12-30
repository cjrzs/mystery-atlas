from __future__ import annotations

from collections.abc import Callable
from typing import Any, Literal, Protocol, TypeVar, get_args

from pydantic import BaseModel, ConfigDict, Field, field_validator


class SourceChapter(BaseModel):
    number: int = Field(ge=1)
    title: str
    text: str
    source_locator: dict[str, Any] = Field(default_factory=dict)
    structural_path: list[str] = Field(default_factory=list)
    content_type: str = "chapter"
    structure_version: str = ""


class BookInput(BaseModel):
    work_id: str
    edition_id: str
    title: str
    author: str
    language: str = "zh-CN"
    structure_version: str = ""
    chapters: list[SourceChapter] = Field(min_length=1)


class SourceCitation(BaseModel):
    chapter: int = Field(ge=1)
    excerpt: str = Field(min_length=1, max_length=500)
    start_char: int | None = Field(default=None, ge=0)
    end_char: int | None = Field(default=None, ge=0)
    page: int | None = Field(default=None, ge=1)
    locator: dict[str, Any] = Field(default_factory=dict)
    verified: bool = False


class EvidenceFinding(BaseModel):
    evidence_id: str = ""
    title: str
    summary: str
    source_type: str = "text"
    status: Literal["confirmed", "inferred", "disputed", "uncertain"] = "confirmed"
    citation: SourceCitation


ClueCategory = Literal[
    "key_clue",
    "misdirection",
    "foreshadowing",
    "contradiction",
    "alibi",
    "physical_evidence",
    "testimony",
    "character_background",
    "motive_opportunity",
]

_CLUE_CATEGORY_ALIASES: dict[str, ClueCategory] = {
    "clue": "key_clue",
    "critical_clue": "key_clue",
    "core_clue": "key_clue",
    "关键线索": "key_clue",
    "核心线索": "key_clue",
    "red_herring": "misdirection",
    "false_clue": "misdirection",
    "误导": "misdirection",
    "误导线索": "misdirection",
    "payoff": "foreshadowing",
    "setup": "foreshadowing",
    "伏笔": "foreshadowing",
    "伏笔回收": "foreshadowing",
    "conflict": "contradiction",
    "inconsistency": "contradiction",
    "discrepancy": "contradiction",
    "矛盾": "contradiction",
    "矛盾点": "contradiction",
    "time_alibi": "alibi",
    "timeline_alibi": "alibi",
    "不在场证明": "alibi",
    "physical": "physical_evidence",
    "object": "physical_evidence",
    "artifact": "physical_evidence",
    "物证": "physical_evidence",
    "witness": "testimony",
    "statement": "testimony",
    "证词": "testimony",
    "目击证词": "testimony",
    "background": "character_background",
    "identity": "character_background",
    "psychology": "character_background",
    "人物背景": "character_background",
    "身份线索": "character_background",
    "motive": "motive_opportunity",
    "opportunity": "motive_opportunity",
    "means": "motive_opportunity",
    "动机": "motive_opportunity",
    "作案动机": "motive_opportunity",
    "动机与机会": "motive_opportunity",
}
_CLUE_CATEGORY_VALUES = frozenset(get_args(ClueCategory))

CLUE_CATEGORY_LABELS: dict[str, str] = {
    "key_clue": "关键线索",
    "misdirection": "误导线索",
    "foreshadowing": "伏笔",
    "contradiction": "矛盾点",
    "alibi": "不在场证明",
    "physical_evidence": "物证",
    "testimony": "证词",
    "character_background": "人物背景",
    "motive_opportunity": "动机与机会",
}

ClueLifecycleStage = Literal[
    "discovered",
    "suspected",
    "verified",
    "refuted",
    "resolved",
]

_CLUE_LIFECYCLE_ALIASES: dict[str, ClueLifecycleStage] = {
    "found": "discovered",
    "introduced": "discovered",
    "initial": "discovered",
    "发现": "discovered",
    "questioned": "suspected",
    "pending": "suspected",
    "uncertain": "suspected",
    "inferred": "suspected",
    "怀疑": "suspected",
    "待验证": "suspected",
    "confirmed": "verified",
    "validated": "verified",
    "supported": "verified",
    "验证": "verified",
    "已验证": "verified",
    "disproved": "refuted",
    "debunked": "refuted",
    "overturned": "refuted",
    "unsupported": "refuted",
    "推翻": "refuted",
    "已推翻": "refuted",
    "paid_off": "resolved",
    "closed": "resolved",
    "explained": "resolved",
    "回收": "resolved",
    "已回收": "resolved",
}
_CLUE_LIFECYCLE_VALUES = frozenset(get_args(ClueLifecycleStage))

CLUE_LIFECYCLE_LABELS: dict[str, str] = {
    "discovered": "已发现",
    "suspected": "怀疑中",
    "verified": "已验证",
    "refuted": "已推翻",
    "resolved": "已回收",
}


class ClueLifecycleStep(BaseModel):
    stage: ClueLifecycleStage = "discovered"
    chapter: int = Field(ge=1)
    note: str = Field(default="", max_length=300)

    @field_validator("stage", mode="before")
    @classmethod
    def normalize_stage(cls, value: Any) -> str:
        raw = str(value or "discovered").strip()
        normalized = raw.casefold().replace(" ", "_").replace("-", "_")
        mapped = _CLUE_LIFECYCLE_ALIASES.get(raw) or _CLUE_LIFECYCLE_ALIASES.get(normalized, normalized)
        return mapped if mapped in _CLUE_LIFECYCLE_VALUES else "discovered"


class ClueCandidateDecision(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    summary: str = Field(min_length=1, max_length=600)
    reasoning_value: str = Field(min_length=1, max_length=400)
    category: ClueCategory = "key_clue"
    status: Literal["confirmed", "inferred", "disputed", "uncertain"] = "uncertain"
    lifecycle_stage: ClueLifecycleStage = "discovered"
    first_chapter: int = Field(ge=1)
    resolved_chapter: int | None = Field(default=None, ge=1)
    related_people: list[str] = Field(default_factory=list)
    related_events: list[str] = Field(default_factory=list)
    related_cases: list[str] = Field(default_factory=list)
    related_claims: list[str] = Field(default_factory=list)
    lifecycle_history: list[ClueLifecycleStep] = Field(default_factory=list)
    evidence_ids: list[str] = Field(default_factory=list)

    @field_validator("category", mode="before")
    @classmethod
    def normalize_category(cls, value: Any) -> str:
        raw = str(value or "key_clue").strip()
        normalized = raw.casefold().replace(" ", "_").replace("-", "_")
        mapped = _CLUE_CATEGORY_ALIASES.get(raw) or _CLUE_CATEGORY_ALIASES.get(normalized, normalized)
        return mapped if mapped in _CLUE_CATEGORY_VALUES else "key_clue"

    @field_validator("lifecycle_stage", mode="before")
    @classmethod
    def normalize_lifecycle_stage(cls, value: Any) -> str:
        raw = str(value or "discovered").strip()
        normalized = raw.casefold().replace(" ", "_").replace("-", "_")
        mapped = _CLUE_LIFECYCLE_ALIASES.get(raw) or _CLUE_LIFECYCLE_ALIASES.get(normalized, normalized)
        return mapped if mapped in _CLUE_LIFECYCLE_VALUES else "discovered"


class ClueExtractionResult(BaseModel):
    clues: list[ClueCandidateDecision] = Field(default_factory=list)


class ClueFinding(BaseModel):
    clue_id: str = ""
    title: str = Field(min_length=1, max_length=120)
    summary: str = Field(min_length=1, max_length=600)
    reasoning_value: str = Field(min_length=1, max_length=400)
    category: ClueCategory = "key_clue"
    status: Literal["confirmed", "inferred", "disputed", "uncertain"] = "uncertain"
    lifecycle_stage: ClueLifecycleStage = "discovered"
    first_chapter: int = Field(ge=1)
    resolved_chapter: int | None = Field(default=None, ge=1)
    related_people: list[str] = Field(default_factory=list)
    related_events: list[str] = Field(default_factory=list)
    related_cases: list[str] = Field(default_factory=list)
    related_claims: list[str] = Field(default_factory=list)
    lifecycle_history: list[ClueLifecycleStep] = Field(default_factory=list)
    citations: list[SourceCitation] = Field(min_length=1, max_length=8)

    @field_validator("category", mode="before")
    @classmethod
    def normalize_category(cls, value: Any) -> str:
        raw = str(value or "key_clue").strip()
        normalized = raw.casefold().replace(" ", "_").replace("-", "_")
        mapped = _CLUE_CATEGORY_ALIASES.get(raw) or _CLUE_CATEGORY_ALIASES.get(normalized, normalized)
        return mapped if mapped in _CLUE_CATEGORY_VALUES else "key_clue"

    @field_validator("lifecycle_stage", mode="before")
    @classmethod
    def normalize_lifecycle_stage(cls, value: Any) -> str:
        raw = str(value or "discovered").strip()
        normalized = raw.casefold().replace(" ", "_").replace("-", "_")
        mapped = _CLUE_LIFECYCLE_ALIASES.get(raw) or _CLUE_LIFECYCLE_ALIASES.get(normalized, normalized)
        return mapped if mapped in _CLUE_LIFECYCLE_VALUES else "discovered"


class PersonFinding(BaseModel):
    name: str
    aliases: list[str] = Field(default_factory=list)
    role: str = ""
    description: str = ""
    first_chapter: int = Field(ge=1)
    citations: list[SourceCitation] = Field(default_factory=list)


RelationKind = Literal[
    "family",
    "romantic",
    "friendship",
    "professional",
    "social",
    "investigation",
    "conflict",
    "crime",
    "testimony",
    "action",
    "suspicion",
    "care",
    "financial",
    "medical",
    "legal",
    "unknown",
]

_RELATION_KIND_ALIASES: dict[str, RelationKind] = {
    "business": "professional",
    "partnership": "professional",
    "parent_child": "family",
    "spouse": "family",
    "marital": "family",
    "marriage": "family",
    "engagement": "family",
    "romantic_interest": "romantic",
    "emotional": "romantic",
    "friend": "friendship",
    "interrogation": "investigation",
    "arrest": "investigation",
    "accusation": "investigation",
    "murder": "crime",
    "killer_victim": "crime",
    "attempted_murder": "crime",
    "blackmail": "crime",
    "suicide": "crime",
    "suspected_murder": "crime",
    "caretaker": "care",
}
_RELATION_KIND_VALUES = frozenset(get_args(RelationKind))


class RelationFinding(BaseModel):
    source: str
    target: str
    label: str
    kind: RelationKind = "unknown"
    status: Literal["confirmed", "inferred", "disputed", "uncertain"] = "inferred"
    first_chapter: int = Field(ge=1)
    citations: list[SourceCitation] = Field(default_factory=list)

    @field_validator("kind", mode="before")
    @classmethod
    def normalize_relation_kind(cls, value: Any) -> str:
        normalized = str(value or "unknown").strip().casefold().replace(" ", "_")
        normalized = _RELATION_KIND_ALIASES.get(normalized, normalized)
        return normalized if normalized in _RELATION_KIND_VALUES else "unknown"


class TimelineEvent(BaseModel):
    chapter: int = Field(ge=1)
    sequence: int = Field(default=1, ge=1)
    summary: str
    story_time: str = ""
    narrative_time: str = ""
    citations: list[SourceCitation] = Field(default_factory=list)


class ClaimFinding(BaseModel):
    statement: str
    kind: Literal["author_explicit", "analysis_inference", "open_question"]
    status: Literal["confirmed", "inferred", "disputed", "uncertain"] = "inferred"
    confidence: float = Field(default=0.5, ge=0, le=1)
    introduced_chapter: int = Field(ge=1)
    resolved_chapter: int | None = Field(default=None, ge=1)
    reasoning: list[str] = Field(default_factory=list)
    citations: list[SourceCitation] = Field(default_factory=list)


class ChapterPersonDecision(BaseModel):
    name: str
    aliases: list[str] = Field(default_factory=list)
    role: str = ""
    description: str = ""
    first_chapter: int = Field(ge=1)
    evidence_ids: list[str] = Field(default_factory=list)


class ChapterRelationDecision(BaseModel):
    source: str
    target: str
    label: str
    kind: RelationKind = "unknown"
    status: Literal["confirmed", "inferred", "disputed", "uncertain"] = "inferred"
    first_chapter: int = Field(ge=1)
    evidence_ids: list[str] = Field(default_factory=list)


class ChapterEventDecision(BaseModel):
    chapter: int = Field(ge=1)
    sequence: int = Field(default=1, ge=1)
    summary: str
    story_time: str = ""
    narrative_time: str = ""
    evidence_ids: list[str] = Field(default_factory=list)


class ChapterClaimDecision(BaseModel):
    statement: str
    kind: Literal["author_explicit", "analysis_inference", "open_question"]
    status: Literal["confirmed", "inferred", "disputed", "uncertain"] = "inferred"
    confidence: float = Field(default=0.5, ge=0, le=1)
    introduced_chapter: int = Field(ge=1)
    resolved_chapter: int | None = Field(default=None, ge=1)
    reasoning: list[str] = Field(default_factory=list)
    evidence_ids: list[str] = Field(default_factory=list)


class ChapterPeopleRelationsResult(BaseModel):
    people: list[ChapterPersonDecision] = Field(default_factory=list)
    relations: list[ChapterRelationDecision] = Field(default_factory=list)


class ChapterEventsResult(BaseModel):
    events: list[ChapterEventDecision] = Field(default_factory=list)


class ChapterInterpretationResult(BaseModel):
    chapter_title: str
    summary: str
    key_points: list[str] = Field(default_factory=list)
    themes: list[str] = Field(default_factory=list)
    claims: list[ChapterClaimDecision] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)


class ChapterAnalysis(BaseModel):
    chapter_number: int = Field(ge=1)
    chapter_title: str
    summary: str
    key_points: list[str] = Field(default_factory=list)
    themes: list[str] = Field(default_factory=list)
    people: list[PersonFinding] = Field(default_factory=list)
    relations: list[RelationFinding] = Field(default_factory=list)
    events: list[TimelineEvent] = Field(default_factory=list)
    evidence: list[EvidenceFinding] = Field(default_factory=list)
    claims: list[ClaimFinding] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)


class PartSynthesis(BaseModel):
    chapter_numbers: list[int]
    summary: str
    core_ideas: list[str] = Field(default_factory=list)
    themes: list[str] = Field(default_factory=list)
    character_arcs: list[str] = Field(default_factory=list)
    timeline: list[TimelineEvent] = Field(default_factory=list)
    mysteries: list[str] = Field(default_factory=list)
    contradictions: list[str] = Field(default_factory=list)
    foreshadowing: list[str] = Field(default_factory=list)
    claims: list[ClaimFinding] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)


class StructureSection(BaseModel):
    title: str
    chapters: list[int]
    purpose: str
    summary: str


class BookSynthesis(BaseModel):
    overview: str
    structure: list[StructureSection] = Field(default_factory=list)
    core_ideas: list[str] = Field(default_factory=list)
    themes: list[str] = Field(default_factory=list)
    character_arcs: list[str] = Field(default_factory=list)
    timeline: list[TimelineEvent] = Field(default_factory=list)
    mysteries: list[str] = Field(default_factory=list)
    contradictions: list[str] = Field(default_factory=list)
    foreshadowing: list[str] = Field(default_factory=list)
    claims: list[ClaimFinding] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)
    action_insights: list[str] = Field(default_factory=list)


class ReconciliationResult(BaseModel):
    final_claims: list[ClaimFinding] = Field(default_factory=list)
    contradictions: list[str] = Field(default_factory=list)
    unsupported_claims: list[str] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)
    review_notes: list[str] = Field(default_factory=list)


class ClaimMergeDecision(BaseModel):
    statement: str
    kind: Literal["author_explicit", "analysis_inference", "open_question"]
    status: Literal["confirmed", "inferred", "disputed", "uncertain"] = "inferred"
    confidence: float = Field(default=0.5, ge=0, le=1)
    introduced_chapter: int = Field(ge=1)
    resolved_chapter: int | None = Field(default=None, ge=1)
    reasoning: list[str] = Field(default_factory=list)
    source_claim_ids: list[str] = Field(default_factory=list)


class ClaimMergeResult(BaseModel):
    claims: list[ClaimMergeDecision] = Field(default_factory=list)
    contradictions: list[str] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)


class BookEditorial(BaseModel):
    overview: str
    structure: list[StructureSection] = Field(default_factory=list)
    core_ideas: list[str] = Field(default_factory=list)
    themes: list[str] = Field(default_factory=list)
    character_arcs: list[str] = Field(default_factory=list)
    mysteries: list[str] = Field(default_factory=list)
    contradictions: list[str] = Field(default_factory=list)
    foreshadowing: list[str] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)
    action_insights: list[str] = Field(default_factory=list)


class BookStructureEditorial(BaseModel):
    overview: str
    structure: list[StructureSection] = Field(default_factory=list)


class BookInterpretationEditorial(BaseModel):
    core_ideas: list[str] = Field(default_factory=list)
    themes: list[str] = Field(default_factory=list)
    character_arcs: list[str] = Field(default_factory=list)
    action_insights: list[str] = Field(default_factory=list)


class BookMysteryEditorial(BaseModel):
    mysteries: list[str] = Field(default_factory=list)
    contradictions: list[str] = Field(default_factory=list)
    foreshadowing: list[str] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)


class ClaimAuditDecision(BaseModel):
    claim_id: str
    verdict: Literal["supported", "unsupported", "uncertain"]


class ClaimAuditResult(BaseModel):
    decisions: list[ClaimAuditDecision] = Field(default_factory=list)
    contradictions: list[str] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)
    review_notes: list[str] = Field(default_factory=list)


class ChapterWorkCheckpoint(BaseModel):
    source_fingerprint: str = ""
    segment_splits: set[str] = Field(default_factory=set)
    segments: dict[str, ChapterAnalysis] = Field(default_factory=dict)
    people_relations_batches: dict[str, ChapterPeopleRelationsResult] = Field(
        default_factory=dict
    )
    people_relations_splits: set[str] = Field(default_factory=set)
    events_batches: dict[str, ChapterEventsResult] = Field(default_factory=dict)
    events_splits: set[str] = Field(default_factory=set)
    interpretation_batches: dict[str, ChapterInterpretationResult] = Field(
        default_factory=dict
    )
    interpretation_splits: set[str] = Field(default_factory=set)


class CaseFact(BaseModel):
    kind: Literal["case","identity","suspect","clue","misdirection","payoff","event","trick","deduction","truth"]
    title: str = Field(min_length=1, max_length=80)
    detail: str = Field(min_length=1, max_length=1200)
    review_note: str = ""
    people: list[str] = Field(default_factory=list)
    premises: list[str] = Field(default_factory=list)
    story_time: str = ""
    order: int = Field(default=0, ge=0)
    citations: list[SourceCitation] = Field(min_length=1, max_length=8)
    status: Literal["inferred","confirmed","uncertain"] = "inferred"


class CaseFile(BaseModel):
    facts: list[CaseFact] = Field(max_length=60)


class ReviewDecision(ClaimAuditDecision):
    note: str = Field(min_length=1,max_length=400)
    citations: list[SourceCitation] = Field(default_factory=list,max_length=4)


class ReviewResult(BaseModel):
    decisions: list[ReviewDecision]


class IdentityLink(BaseModel):
    left: str
    right: str
    reveal: int = Field(ge=1)
    kind: Literal["short", "identity", "context"]
    evidence: list[SourceCitation] = Field(min_length=1)


class AnalysisCheckpoint(BaseModel):
    part_batches: dict[str, PartSynthesis] = Field(default_factory=dict)
    part_splits: set[str] = Field(default_factory=set)
    editorial_batches: dict[str, BookEditorial] = Field(default_factory=dict)
    preserved_claim_batches: set[str] = Field(default_factory=set)
    revelations: list[IdentityLink] | None = None
    identity_links: list[IdentityLink] | None = None
    case_recheck: ReviewResult | None = None
    engine_key: str = ""
    elapsed_ms: int = 0
    calls: list[dict[str, Any]] = Field(default_factory=list)
    case_splits: set[str] = Field(default_factory=set)
    case_batches: dict[str, CaseFile] = Field(default_factory=dict)
    case_audit: ClaimAuditResult | None = None
    case_reviews: dict[str, ClaimAuditResult] = Field(default_factory=dict)
    clue_batches: dict[str, ClueExtractionResult] = Field(default_factory=dict)
    clue_splits: set[str] = Field(default_factory=set)
    clues: list[ClueFinding] | None = None
    chapters: list[ChapterAnalysis] = Field(default_factory=list)
    chapter_work: dict[str, ChapterWorkCheckpoint] = Field(default_factory=dict)
    parts: list[PartSynthesis] = Field(default_factory=list)
    claim_merge_batches: dict[str, ClaimMergeResult] = Field(default_factory=dict)
    claim_merge_splits: set[str] = Field(default_factory=set)
    book_claims: list[ClaimFinding] | None = None
    claim_contradictions: list[str] = Field(default_factory=list)
    claim_uncertainties: list[str] = Field(default_factory=list)
    editorial: BookEditorial | None = None
    editorial_split: bool = False
    editorial_structure: BookStructureEditorial | None = None
    editorial_interpretation: BookInterpretationEditorial | None = None
    editorial_mysteries: BookMysteryEditorial | None = None
    claim_audit_batches: dict[str, ClaimAuditResult] = Field(default_factory=dict)
    claim_audit_splits: set[str] = Field(default_factory=set)
    synthesis: BookSynthesis | None = None
    reconciliation: ReconciliationResult | None = None


class EvidenceAudit(BaseModel):
    total_citations: int = 0
    verified_citations: int = 0
    unverified_citations: int = 0
    coverage: float = Field(default=0, ge=0, le=1)
    warnings: list[str] = Field(default_factory=list)


class BookAnalysis(BaseModel):
    identity_links: list[IdentityLink] = Field(default_factory=list)
    model_config = ConfigDict(extra="forbid")

    schema_version: str = "1.0"
    engine: dict[str, Any] = Field(default_factory=dict)
    investigation: list[CaseFact] = Field(default_factory=list)
    clues: list[ClueFinding] = Field(default_factory=list)
    work_id: str
    edition_id: str
    title: str
    author: str
    chapters: list[ChapterAnalysis]
    synthesis: BookSynthesis
    reconciliation: ReconciliationResult
    evidence_index: list[EvidenceFinding] = Field(default_factory=list)
    audit: EvidenceAudit


class AnalysisProgress(BaseModel):
    stage: str
    progress: int = Field(ge=0, le=100)
    detail: str = ""


ProgressCallback = Callable[[AnalysisProgress], None]
CheckpointCallback = Callable[[AnalysisCheckpoint], None]

ResponseT = TypeVar("ResponseT", bound=BaseModel)


class ModelAdapter(Protocol):
    def generate(
        self,
        *,
        task: str,
        system: str,
        prompt: str,
        response_model: type[ResponseT],
        model: str,
        temperature: float = 0.1,
    ) -> ResponseT: ...
