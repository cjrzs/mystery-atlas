from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..database import get_session
from ..models import User
from ..schemas import LoginRequest, ReaderPreferences, RegisterRequest, UserResponse
from ..security import (
    SESSION_COOKIE,
    create_session_token,
    get_current_user,
    hash_password,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["authentication"])


def set_session_cookie(response: Response, user: User) -> None:
    settings = get_settings()
    response.set_cookie(
        key=SESSION_COOKIE,
        value=create_session_token(user),
        max_age=settings.session_ttl_hours * 60 * 60,
        httponly=True,
        secure=(
            settings.session_cookie_secure
            if settings.session_cookie_secure is not None
            else settings.environment == "production"
        ),
        samesite="lax",
        path="/",
    )


@router.post("/register", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
def register(
    request: RegisterRequest,
    connection: Request,
    response: Response,
    session: Session = Depends(get_session),
) -> User:
    from ..analysis_budget import account
    from .points import limit

    if get_settings().environment != "development":
        limit(session, "register:" + connection.client.host, 10)
    email = request.email.lower()
    if session.scalar(select(User).where(User.email == email)) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="该邮箱已经注册")

    user_count = session.scalar(select(func.count()).select_from(User)) or 0
    current_settings = get_settings()
    first_user_is_admin = (
        current_settings.environment == "development" or current_settings.first_user_admin
    )
    role = "admin" if first_user_is_admin and user_count == 0 else "user"
    user = User(
        email=email,
        display_name=request.display_name.strip(),
        password_hash=hash_password(request.password),
        role=role,
        email_verified=current_settings.environment == "development"
        and not current_settings.smtp_host,
    )
    session.add(user)
    session.flush()
    account(session, user)
    session.commit()
    session.refresh(user)
    set_session_cookie(response, user)
    return user


@router.post("/login", response_model=UserResponse)
def login(
    request: LoginRequest,
    response: Response,
    session: Session = Depends(get_session),
) -> User:
    user = session.scalar(select(User).where(User.email == request.email.lower()))
    if user is None or not verify_password(request.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="邮箱或密码错误")
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="账户已停用")
    set_session_cookie(response, user)
    return user


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(response: Response) -> None:
    response.delete_cookie(SESSION_COOKIE, path="/")


@router.get("/me", response_model=UserResponse)
def me(user: User = Depends(get_current_user)) -> User:
    return user


@router.get("/reader-preferences", response_model=ReaderPreferences)
def get_reader_preferences(
    user: User = Depends(get_current_user),
) -> ReaderPreferences:
    return ReaderPreferences.model_validate(user.reader_preferences or {})


@router.patch("/reader-preferences", response_model=ReaderPreferences)
def update_reader_preferences(
    request: ReaderPreferences,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ReaderPreferences:
    user.reader_preferences = request.model_dump()
    session.commit()
    return request
