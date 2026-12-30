from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from mystery_atlas_analyzer.points import IDENTITY_CAP, reserve
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..analysis_budget import (
    account,
    clear_analysis_result,
    edition_source,
    estimate_chapters,
    fund_book,
    model_settings,
)
from ..analysis_dispatch import schedule_analysis, schedule_clue_refresh
from ..analysis_retry import (
    can_manage_analysis,
    can_restart_from_beginning,
    can_retry_from_checkpoint,
    should_reparse_source,
)
from ..book_structure import reparse_import_structure
from ..config import get_settings
from ..database import get_session
from ..models import AnalysisJob, BookImport, Edition, User, Work
from ..schemas import AnalysisJobDetailResponse, AnalysisQuoteRequest, ClueRefreshResponse
from ..security import get_current_user

router = APIRouter(prefix="/analysis-jobs", tags=["analysis jobs"])


@router.get("/{job_id}/quote")
def retry_quote(
    job_id: str, user: User = Depends(get_current_user), session: Session = Depends(get_session)
):
    job = session.get(AnalysisJob, job_id)
    if not job:
        raise HTTPException(404, "任务不存在。")
    edition = session.get(Edition, job.edition_id)
    work = session.get(Work, job.work_id)
    if not work or not edition or not can_manage_analysis(user, work, edition):
        raise HTTPException(403, "无权查看此任务。")
    book = edition_source(session, job.edition_id)
    if not book:
        raise HTTPException(422, "缺少原始书籍，无法试算。")
    w = account(session, user)
    if not w.verified:
        raise HTTPException(403, "请先验证邮箱。")
    cap = estimate_chapters(book.chapters).summary()["points"]
    response = {
        "quoted_points": 0 if w.personal else cap,
        "available": w.free + w.paid,
        "model_source": "personal" if w.personal else "platform",
    }
    session.commit()
    return response


@router.post(
    "/{job_id}/retry",
    response_model=AnalysisJobDetailResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
def retry_analysis(
    job_id: str,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
    quote: AnalysisQuoteRequest | None = None,
) -> AnalysisJob:
    job = session.get(AnalysisJob, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="分析任务不存在")
    work = session.get(Work, job.work_id)
    edition = session.get(Edition, job.edition_id)
    if work is None or edition is None:
        raise HTTPException(status_code=404, detail="作品或版本不存在")
    if not can_manage_analysis(user, work, edition):
        raise HTTPException(
            status_code=403,
            detail="只有作品所有者、维护者或管理员可以重新分析",
        )
    if job.status not in {
        "failed",
        "waiting_configuration",
        "waiting_structure_review",
    }:
        raise HTTPException(status_code=409, detail="该分析任务当前不可重新分析")

    book_import = session.scalar(
        select(BookImport)
        .where(BookImport.edition_id == edition.id)
        .order_by(BookImport.created_at.desc())
    )
    reparse = should_reparse_source(job, book_import)
    structure_changed = False
    if reparse and book_import is not None:
        try:
            structure_changed = reparse_import_structure(
                session,
                book_import=book_import,
                edition=edition,
            )
        except (OSError, ValueError) as exc:
            raise HTTPException(
                status_code=422,
                detail=f"无法重新提取原始文件：{exc}",
            ) from exc
        job.structure_version = book_import.structure_version
        book_import.stage = (
            "structure_review_required"
            if book_import.structure_requires_review
            else "ready_for_analysis"
        )
        if book_import.structure_requires_review:
            clear_analysis_result(session, job)
            job.status = "waiting_structure_review"
            job.stage = "structure_review"
            job.progress = 0
            job.error = None
            session.commit()
            session.refresh(job)
            return job

    resume = not structure_changed and not reparse and can_retry_from_checkpoint(job)
    if not resume:
        clear_analysis_result(session, job)
    schedule_analysis(
        job,
        background_tasks,
        fund_book(session, user, job, request=quote),
        resume=resume,
    )
    session.commit()
    session.refresh(job)
    return job


@router.post(
    "/{job_id}/retry-stage",
    response_model=AnalysisJobDetailResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
def retry_failed_stage(
    job_id: str,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> AnalysisJob:
    job = session.get(AnalysisJob, job_id)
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
        fund_book(session, user, job),
        resume=True,
    )
    session.commit()
    session.refresh(job)
    return job


@router.post(
    "/{job_id}/restart",
    response_model=AnalysisJobDetailResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
def restart_failed_analysis(
    job_id: str,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> AnalysisJob:
    job = session.get(AnalysisJob, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="分析任务不存在")
    work = session.get(Work, job.work_id)
    edition = session.get(Edition, job.edition_id)
    if work is None or edition is None:
        raise HTTPException(status_code=404, detail="作品或版本不存在")
    if not can_manage_analysis(user, work, edition):
        raise HTTPException(
            status_code=403,
            detail="只有作品所有者、维护者或管理员可以重新分析",
        )
    if job.status not in {"failed", "waiting_configuration"}:
        raise HTTPException(status_code=409, detail="该分析任务当前不可重新分析")
    if not can_restart_from_beginning(job):
        raise HTTPException(
            status_code=409,
            detail="该任务存在可恢复的阶段检查点，请使用失败阶段重试",
        )

    clear_analysis_result(session, job)
    schedule_analysis(
        job,
        background_tasks,
        fund_book(session, user, job),
        resume=False,
    )
    session.commit()
    session.refresh(job)
    return job


@router.post("/{job_id}/reanalyze", response_model=AnalysisJobDetailResponse, status_code=202)
def reanalyze_completed(
    job_id: str,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> AnalysisJob:
    previous = session.get(AnalysisJob, job_id)
    if previous is None:
        raise HTTPException(404, "分析任务不存在")
    work = session.get(Work, previous.work_id)
    edition = session.get(Edition, previous.edition_id)
    if work is None or edition is None or edition.work_id != work.id:
        raise HTTPException(404, "作品或版本不存在")
    if not can_manage_analysis(user, work, edition):
        raise HTTPException(403, "无权重新分析")
    # Serialize requests per work on both SQLite and PostgreSQL.
    session.execute(update(Work).where(Work.id == work.id).values(updated_at=Work.updated_at))
    latest = session.scalar(
        select(AnalysisJob.id)
        .where(AnalysisJob.work_id == work.id)
        .order_by(AnalysisJob.created_at.desc())
        .limit(1)
    )
    active = session.scalar(
        select(AnalysisJob.id)
        .where(
            AnalysisJob.work_id == work.id,
            AnalysisJob.status.in_(["queued", "running", "waiting_configuration"]),
        )
        .limit(1)
    )
    if active or latest != job_id or previous.status != "completed":
        raise HTTPException(409, "已有新任务或分析尚未完成，请刷新")
    source = session.scalar(
        select(BookImport)
        .where(BookImport.edition_id == edition.id)
        .order_by(BookImport.created_at.desc())
    )
    if not source or not source.chapters or source.structure_requires_review:
        raise HTTPException(422, "请先确认原书及章节结构")
    job = AnalysisJob(
        work_id=work.id,
        edition_id=edition.id,
        track="full",
        structure_version=source.structure_version,
        stage="source_validation",
        result_summary={},
    )
    session.add(job)
    session.flush()
    schedule_analysis(job, background_tasks, fund_book(session, user, job, source))
    session.commit()
    session.refresh(job)
    return job


@router.post(
    "/{job_id}/refresh-clues",
    response_model=ClueRefreshResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
def refresh_completed_clues(
    job_id: str,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ClueRefreshResponse:
    """Re-extract clues for a completed work by reusing its existing analysis results."""
    job = session.get(AnalysisJob, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="分析任务不存在")
    work = session.get(Work, job.work_id)
    edition = session.get(Edition, job.edition_id)
    if work is None or edition is None or edition.work_id != work.id:
        raise HTTPException(status_code=404, detail="作品或版本不存在")
    if not can_manage_analysis(user, work, edition):
        raise HTTPException(status_code=403, detail="无权重处理线索")
    if job.status != "completed" or job.track != "full":
        raise HTTPException(status_code=409, detail="仅支持对已完成的整书分析重处理线索")
    source = edition_source(session, job.edition_id)
    cap = (
        max(1, estimate_chapters(source.chapters).summary()["points"] // 4)
        if source and source.chapters
        else 100
    )
    token = reserve(session, account(session, user), "clues", "重新提取线索", cap, reference=job.id)
    refresh_status = schedule_clue_refresh(
        job, background_tasks, model_settings(session, token), token=token
    )
    if refresh_status != "queued":
        session.rollback()
    else:
        session.commit()
    return ClueRefreshResponse(
        job_id=job.id,
        work_id=work.id,
        status=refresh_status,
    )


@router.post("/{job_id}/refresh-identities", status_code=202)
def refresh_completed_identities(
    job_id: str,
    background_tasks: BackgroundTasks,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_session)],
) -> dict[str, str]:
    from time import time
    from uuid import uuid4

    from ..analysis_dispatch import dispatch_identity_refresh
    from ..analysis_retry import identity_status

    job = session.get(AnalysisJob, job_id)
    if job is None:
        raise HTTPException(404, "分析任务不存在")
    work = session.get(Work, job.work_id)
    edition = session.get(Edition, job.edition_id)
    if work is None or edition is None or edition.work_id != work.id:
        raise HTTPException(404, "作品或版本不存在")
    if not can_manage_analysis(user, work, edition):
        raise HTTPException(403, "无权整理人物身份")
    session.execute(update(Work).where(Work.id == work.id).values(updated_at=Work.updated_at))
    session.refresh(job, with_for_update=True)
    latest = session.scalar(
        select(AnalysisJob.id)
        .where(AnalysisJob.work_id == work.id)
        .order_by(AnalysisJob.created_at.desc(), AnalysisJob.id.desc())
        .limit(1)
    )
    if latest != job.id or job.track != "full" or job.status != "completed":
        raise HTTPException(409, "仅支持整理最新已完成的整书分析")
    if identity_status(job) == "running":
        raise HTTPException(409, "正在整理人物身份，请稍后查看")
    raw = job.result_summary
    if (
        not isinstance(raw, dict)
        or raw.get("work_id") != work.id
        or raw.get("edition_id") != job.edition_id
        or not isinstance(raw.get("chapters"), list)
        or not any(isinstance(ch, dict) and ch.get("people") for ch in raw["chapters"])
    ):
        raise HTTPException(422, "缺少可复用的章节人物记录，原分析已保留")
    token = str(uuid4())
    reserve(
        session,
        account(session, user),
        "identity",
        "整理人物身份",
        IDENTITY_CAP,
        reference=job.id,
        token=token,
    )
    model_settings(session, token)
    job.result_summary = {
        **raw,
        "identity_refresh": {
            "status": "running",
            "token": token,
            "started": time(),
        },
    }
    session.commit()
    background_tasks.add_task(
        dispatch_identity_refresh, job_id, token, get_settings().analysis_execution
    )
    return {"job_id": job_id, "status": "running"}
