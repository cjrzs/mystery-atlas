from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session, defer

from ..analysis_budget import fund_book
from ..analysis_dispatch import schedule_analysis
from ..analysis_retry import can_manage_analysis, can_retry_from_checkpoint
from ..analysis_views import workbench_analysis
from ..database import get_session
from ..knowledge import KnowledgeGraph, graph_data
from ..models import AnalysisJob, BookImport, Edition, PrivateLibraryBook, User, Work
from ..reader_views import reader_chapter, reader_response
from ..schemas import (
    AnalysisJobDetailResponse,
    LibraryItemResponse,
    ProgressUpdate,
    ReaderChapter,
    ReaderResponse,
    WorkbenchAnalysisResponse,
)
from ..security import get_current_user

router = APIRouter(prefix="/library", tags=["private archive"])


def work_tags(work: Work | None) -> list[str]:
    return list(work.tags or []) if work else []


def serialize_item(item: PrivateLibraryBook, user: User, session: Session) -> LibraryItemResponse:
    work = session.get(Work, item.work_id) if item.work_id else None
    edition = session.get(Edition, item.edition_id) if item.edition_id else None
    return LibraryItemResponse(
        id=item.id,
        kind=item.kind,
        work_id=work.id if work else None,
        work_slug=work.slug if work else None,
        edition_id=edition.id if edition else None,
        title=work.title if work else "已删除的作品",
        author=work.author if work else "",
        tags=work_tags(work),
        visibility=edition.visibility if edition else "unavailable",
        current_chapter=item.current_chapter,
        progress=item.progress,
        analysis_progress=work.analysis_progress if work else 0,
        is_maintainer=bool(
            (work and work.maintainer_id == user.id)
            or (edition and edition.maintainer_id == user.id)
        ),
        updated_at=item.updated_at,
    )


@router.get("", response_model=list[LibraryItemResponse])
def list_library(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> list[LibraryItemResponse]:
    items = list(
        session.scalars(
            select(PrivateLibraryBook)
            .where(PrivateLibraryBook.user_id == user.id)
            .order_by(PrivateLibraryBook.updated_at.desc())
        )
    )
    return [serialize_item(item, user, session) for item in items]


@router.post(
    "/public/{edition_id}",
    response_model=LibraryItemResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_public_reading_record(
    edition_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> LibraryItemResponse:
    edition = session.get(Edition, edition_id)
    if edition is None or edition.visibility != "public" or not edition.is_available:
        raise HTTPException(status_code=404, detail="公共版本不存在")
    work = session.get(Work, edition.work_id)
    if work is None or work.visibility != "public":
        raise HTTPException(status_code=404, detail="公共作品不存在")
    item = session.scalar(
        select(PrivateLibraryBook).where(
            PrivateLibraryBook.user_id == user.id,
            PrivateLibraryBook.edition_id == edition.id,
        )
    )
    if item is None:
        item = PrivateLibraryBook(
            user_id=user.id,
            work_id=work.id,
            edition_id=edition.id,
            object_key=f"{user.id}:{edition.id}",
            kind="public_reading",
        )
        session.add(item)
        session.commit()
        session.refresh(item)
    return serialize_item(item, user, session)


@router.get(
    "/{item_id}/reader",
    response_model=ReaderResponse,
    response_model_exclude_unset=True,
)
def get_private_reader(
    item_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ReaderResponse:
    item, work, edition, book_import = private_reader_source(item_id, user, session)
    return reader_response(work, edition, book_import).model_copy(
        update={"current_chapter": item.current_chapter}
    )


def private_reader_source(
    item_id: str,
    user: User,
    session: Session,
    *, metadata_only: bool = False,
) -> tuple[PrivateLibraryBook, Work, Edition, BookImport]:
    item = session.get(PrivateLibraryBook, item_id)
    if item is None or item.user_id != user.id:
        raise HTTPException(status_code=404, detail="私人档案不存在")
    work = session.get(Work, item.work_id) if item.work_id else None
    edition = session.get(Edition, item.edition_id) if item.edition_id else None
    if work is None or edition is None:
        raise HTTPException(status_code=404, detail="书籍版本不可用")
    book_import = session.scalar(
        (select(BookImport).options(defer(BookImport.chapters)) if metadata_only else select(BookImport))
        .where(BookImport.edition_id == edition.id)
        .where(BookImport.finalized_at.is_not(None))
    )
    if book_import is None:
        raise HTTPException(status_code=404, detail="版本正文不可用")
    return item, work, edition, book_import


@router.get(
    "/{item_id}/reader/chapters/{chapter_number}",
    response_model=ReaderChapter,
    response_model_exclude_unset=True,
)
def get_private_reader_chapter(
    item_id: str,
    chapter_number: int,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ReaderChapter:
    _, _, _, book_import = private_reader_source(item_id, user, session)
    chapter = reader_chapter(book_import, chapter_number)
    if chapter is None:
        raise HTTPException(status_code=404, detail="章节不存在")
    return chapter


@router.get("/{item_id}/analysis", response_model=WorkbenchAnalysisResponse)
def get_private_analysis(
    item_id: str,
    through_chapter: int = Query(default=1, ge=1, le=2_147_483_647),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> WorkbenchAnalysisResponse:
    item = session.get(PrivateLibraryBook, item_id)
    if item is None or item.user_id != user.id:
        raise HTTPException(status_code=404, detail="私人档案不存在")
    work = session.get(Work, item.work_id) if item.work_id else None
    if work is None:
        raise HTTPException(status_code=404, detail="作品不存在")
    return workbench_analysis(work, through_chapter, session, user=user)


@router.post(
    "/{item_id}/analysis/retry",
    response_model=AnalysisJobDetailResponse,
)
def retry_private_analysis(
    item_id: str,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> AnalysisJob:
    item = session.get(PrivateLibraryBook, item_id)
    if item is None or item.user_id != user.id or item.edition_id is None:
        raise HTTPException(status_code=404, detail="私人档案不存在")
    job = session.scalar(
        select(AnalysisJob)
        .where(AnalysisJob.edition_id == item.edition_id)
        .order_by(AnalysisJob.created_at.desc())
    )
    if job is None:
        raise HTTPException(status_code=404, detail="分析任务不存在")
    work = session.get(Work, job.work_id)
    edition = session.get(Edition, job.edition_id)
    if work is None or edition is None:
        raise HTTPException(status_code=404, detail="作品或版本不存在")
    if not can_manage_analysis(user, work, edition):
        raise HTTPException(
            status_code=403,
            detail="只有作品所有者、维护者或管理员可以重试分析",
        )
    if job.status not in {"failed", "waiting_configuration"}:
        raise HTTPException(status_code=409, detail="该分析任务当前不可重试")
    if not can_retry_from_checkpoint(job):
        raise HTTPException(
            status_code=409,
            detail="该任务没有可用的阶段检查点，无法在不重跑前置阶段的情况下恢复",
        )
    schedule_analysis(
        job,
        background_tasks,
        fund_book(session,user,job),
        resume=True,
    )
    session.commit()
    session.refresh(job)
    return job


@router.patch("/{item_id}/progress", response_model=LibraryItemResponse)
def update_progress(
    item_id: str,
    request: ProgressUpdate,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> LibraryItemResponse:
    item = session.get(PrivateLibraryBook, item_id)
    if item is None or item.user_id != user.id:
        raise HTTPException(status_code=404, detail="私人档案不存在")
    item.current_chapter = request.current_chapter
    item.progress = request.progress
    session.commit()
    session.refresh(item)
    return serialize_item(item, user, session)


@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_library_record(
    item_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> None:
    item = session.get(PrivateLibraryBook, item_id)
    if item is None or item.user_id != user.id:
        raise HTTPException(status_code=404, detail="私人档案不存在")
    session.delete(item)
    session.commit()


@router.get("/{item_id}/knowledge-graph", response_model=KnowledgeGraph)
def get_private_knowledge_graph(
    item_id: str,
    through_chapter: int = Query(default=1, ge=1, le=2_147_483_647),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> KnowledgeGraph:
    item = session.get(PrivateLibraryBook, item_id)
    if item is None or item.user_id != user.id:
        raise HTTPException(status_code=404, detail="私人档案不存在")
    work = session.get(Work, item.work_id) if item.work_id else None
    if work is None:
        raise HTTPException(status_code=404, detail="作品不存在")
    return graph_data(work, through_chapter, session)
