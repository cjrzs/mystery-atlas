from datetime import UTC, datetime, timedelta

import jwt
from fastapi import HTTPException

from .config import get_settings
from .models import BookImport
from .security import ALGORITHM


def issue(book: BookImport, actor: str, ceiling: int, purpose: str, **data) -> str:
    return jwt.encode(
        {
            "aud": "assistant-" + purpose,
            "reader": actor,
            "edition": book.edition_id,
            "version": book.structure_version,
            "import": book.id,
            "ceiling": ceiling,
            "exp": datetime.now(UTC) + timedelta(hours=8),
            **data,
        },
        get_settings().session_secret,
        algorithm=ALGORITHM,
    )


def verify(token: str, book: BookImport, actor: str, purpose: str) -> dict:
    try:
        data = jwt.decode(
            token,
            get_settings().session_secret,
            algorithms=[ALGORITHM],
            audience="assistant-" + purpose,
            options={"require": ["exp", "aud"]},
        )
    except jwt.InvalidTokenError:
        raise HTTPException(409, "阅读凭证已失效，请刷新页面重新提问") from None
    if (
        data.get("reader") != actor
        or data.get("edition") != book.edition_id
        or data.get("version") != book.structure_version
        or data.get("import") != book.id
    ):
        raise HTTPException(409, "对话与当前阅读版本不匹配，请重新提问")
    return data
