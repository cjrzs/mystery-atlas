from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session, defer

from ..analysis_views import count_work_clues, graph_for_work, workbench_analysis
from ..assistant_tokens import issue
from ..database import get_session
from ..knowledge import KnowledgeGraph, graph_data
from ..models import (
    BookImport,
    CaseRecord,
    Edition,
    Person,
    User,
    Work,
)
from ..reader_views import reader_chapter, reader_response
from ..schemas import (
    GraphSnapshot,
    ReaderChapter,
    ReaderResponse,
    WorkbenchAnalysisResponse,
    WorkSummary,
)
from ..security import get_optional_user

router = APIRouter(prefix="/works", tags=["public works"])


def work_tags(work: Work) -> list[str]:
    return list(work.tags or [])


def work_summary(work: Work, session: Session) -> WorkSummary:
    maintainer = session.get(User, work.maintainer_id) if work.maintainer_id else None
    return WorkSummary(
        id=work.id,
        slug=work.slug,
        title=work.title,
        author=work.author,
        region=work.region or "",
        year=work.publication_year or 0,
        tags=work_tags(work),
        cases=session.scalar(
            select(func.count()).select_from(CaseRecord).where(CaseRecord.work_id == work.id)
        ) or 0,
        people=session.scalar(
            select(func.count()).select_from(Person).where(Person.work_id == work.id)
        ) or 0,
        clues=count_work_clues(work.id, session),
        analysis_progress=work.analysis_progress,
        status=work.status,
        visibility=work.visibility,
        edition_count=session.scalar(
            select(func.count())
            .select_from(Edition)
            .where(Edition.work_id == work.id, Edition.visibility == "public")
        ) or 0,
        unresolved_feedback_count=work.unresolved_feedback_count,
        maintainer_name=maintainer.display_name if maintainer else "待接管",
        updated_at=work.updated_at,
    )


@router.get("", response_model=list[WorkSummary])
def list_works(session: Session = Depends(get_session)) -> list[WorkSummary]:
    database_works = list(
        session.scalars(
            select(Work)
            .where(Work.visibility == "public")
            .order_by(Work.updated_at.desc())
        )
    )
    return [work_summary(work, session) for work in database_works]


@router.get("/{slug}", response_model=WorkSummary)
def get_work(slug: str, session: Session = Depends(get_session)) -> WorkSummary:
    work = session.scalar(
        select(Work).where(Work.slug == slug, Work.visibility == "public")
    )
    if work is not None:
        return work_summary(work, session)
    raise HTTPException(status_code=404, detail="作品不存在")


@router.get(
    "/{slug}/reader",
    response_model=ReaderResponse,
    response_model_exclude_unset=True,
)
def get_reader(
    slug: str,
    edition_id: str | None = None,
    session: Session = Depends(get_session),
) -> ReaderResponse:
    work, edition, book_import = public_reader_source(slug, edition_id, session)
    return reader_response(work, edition, book_import)


def public_reader_source(
    slug: str,
    edition_id: str | None,
    session: Session,
    *, metadata_only: bool = False,
) -> tuple[Work, Edition, BookImport]:
    work = session.scalar(
        select(Work).where(Work.slug == slug, Work.visibility == "public")
    )
    if work is None:
        raise HTTPException(status_code=404, detail="该作品暂时没有真实阅读版本")

    query = select(Edition).where(
        Edition.work_id == work.id,
        Edition.visibility == "public",
        Edition.is_available.is_(True),
    )
    if edition_id:
        query = query.where(Edition.id == edition_id)
    edition = session.scalar(query.order_by(Edition.created_at.asc()))
    if edition is None:
        raise HTTPException(status_code=404, detail="暂无可读版本")
    book_import = session.scalar(
        (select(BookImport).options(defer(BookImport.chapters)) if metadata_only else select(BookImport))
        .where(BookImport.edition_id == edition.id)
        .where(BookImport.finalized_at.is_not(None))
    )
    if book_import is None:
        raise HTTPException(status_code=404, detail="版本正文不可用")
    return work, edition, book_import


@router.get(
    "/{slug}/reader/chapters/{chapter_number}",
    response_model=ReaderChapter,
    response_model_exclude_unset=True,
)
def get_reader_chapter(
    slug: str,
    chapter_number: int,
    edition_id: str | None = None,
    assistant_scope: bool = False,
    session: Session = Depends(get_session),
) -> ReaderChapter:
    _, _, book_import = public_reader_source(slug, edition_id, session)
    chapter = reader_chapter(book_import, chapter_number)
    if chapter is None:
        raise HTTPException(status_code=404, detail="章节不存在")
    if assistant_scope:
        chapter.assistant_grant = issue(book_import, "public", chapter_number, "public-scope")
    return chapter


@router.get("/{slug}/analysis", response_model=WorkbenchAnalysisResponse)
def get_workbench_analysis(
    slug: str,
    through_chapter: int = Query(default=1, ge=1, le=2_147_483_647),
    user: User | None = Depends(get_optional_user),
    session: Session = Depends(get_session),
) -> WorkbenchAnalysisResponse:
    work = session.scalar(
        select(Work).where(Work.slug == slug, Work.visibility == "public")
    )
    if work is None:
        raise HTTPException(status_code=404, detail="作品不存在")
    return workbench_analysis(work, through_chapter, session, user=user)


@router.get("/{slug}/graph", response_model=GraphSnapshot)
def get_graph(
    slug: str,
    through_chapter: int = Query(default=1, ge=1, le=2_147_483_647),
    session: Session = Depends(get_session),
) -> GraphSnapshot:
    work = session.scalar(select(Work).where(Work.slug == slug, Work.visibility == "public"))
    if work is None:
        raise HTTPException(status_code=404, detail="作品不存在")
    return graph_for_work(work, through_chapter, session)


@router.get("/{slug}/knowledge-graph", response_model=KnowledgeGraph)
def get_knowledge_graph(
    slug: str,
    through_chapter: int = Query(default=1, ge=1, le=2_147_483_647),
    session: Session = Depends(get_session),
) -> KnowledgeGraph:
    work = session.scalar(select(Work).where(Work.slug == slug, Work.visibility == "public"))
    if work is None:
        raise HTTPException(status_code=404, detail="作品不存在")
    return graph_data(work, through_chapter, session)
