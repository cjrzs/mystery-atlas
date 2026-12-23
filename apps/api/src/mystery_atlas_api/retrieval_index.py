"""Derived retrieval database. One immutable index per imported revision, shared by its readers."""

import hashlib
import logging
import re
import time
import unicodedata
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from functools import lru_cache
from pathlib import Path
from threading import Lock

import numpy as np
from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    Index,
    Integer,
    LargeBinary,
    MetaData,
    String,
    Table,
    create_engine,
    delete,
    insert,
    select,
    text,
    update,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import defer

from .assistant_context import passages
from .config import get_settings
from .database import SessionLocal
from .local_models import (
    DIMENSION,
    encoder,
    estimate_tokens,
    groups,
    index_model_id,
    installed,
    passage_text,
)
from .models import BookImport

log = logging.getLogger(__name__)
metadata = MetaData()
catalog = Table(
    "reader_indexes",
    metadata,
    Column("key", String(64), primary_key=True),
    Column("book", String(36), nullable=False, index=True),
    Column("chapters", Integer, nullable=False),
    Column("size", Integer, nullable=False),
    Column("done", Integer, nullable=False),
    Column("tokens", Integer, nullable=False),
    Column("elapsed_ms", Integer, nullable=False),
    Column("ready", Boolean, nullable=False),
)
chunks = Table(
    "reader_chunks",
    metadata,
    Column("key", String(64), primary_key=True),
    Column("seq", Integer, primary_key=True),
    Column("chapter", Integer, nullable=False),
    Column("members", JSON, nullable=False),
    Column("lex", JSON().with_variant(JSONB(), "postgresql"), nullable=False),
    Column("length", Integer, nullable=False),
    Column("embedding", Vector(DIMENSION).with_variant(LargeBinary(), "sqlite"), nullable=False),
)
Index("ix_reader_scope", chunks.c.key, chunks.c.chapter)
Index("ix_reader_terms", chunks.c.lex, postgresql_using="gin").ddl_if(dialect="postgresql")


def index_key(book: BookImport):
    fields = (
        index_model_id(),
        book.id,
        book.work_id,
        book.edition_id,
        book.content_hash,
        book.structure_version,
        book.updated_at.isoformat() if book.updated_at else None,
    )
    return hashlib.sha256(repr(fields).encode()).hexdigest()


def words(value: str):
    value = "".join(
        c for c in unicodedata.normalize("NFKD", value.casefold()) if not unicodedata.combining(c)
    )
    for match in re.findall(r"[\u3400-\u9fff]+|[^\W_\u3400-\u9fff]+", value):
        if not "\u3400" <= match[0] <= "\u9fff" or len(match) == 1:
            yield match
        else:
            for i in range(len(match) - 1):
                yield match[i : i + 2]


@lru_cache(maxsize=2)
def storage():
    settings = get_settings()
    url = settings.retrieval_database_url or settings.database_url
    if not settings.retrieval_database_url and url.startswith("sqlite"):
        path = Path(settings.retrieval_dir)
        path.mkdir(parents=True, exist_ok=True)
        url = f"sqlite:///{path / 'index.db'}"
    pg = url.startswith("postgresql")
    engine = create_engine(
        url, pool_pre_ping=True, connect_args={"connect_timeout": 3} if pg else {}
    )
    with engine.begin() as db:
        if pg:
            db.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
        metadata.create_all(db)
    return engine


def state(key):
    with storage().connect() as db:
        return db.execute(select(catalog).where(catalog.c.key == key)).mappings().first()


def build_index(book: BookImport, encode=None):
    """Commit only complete batches. Resume interrupted work and publish after every chunk exists."""
    key = index_key(book)
    engine = storage()
    status = state(key)
    if status and status.ready:
        return status
    if not book.chapters or any(
        not isinstance(c, dict) or c.get("number") != i for i, c in enumerate(book.chapters, 1)
    ):
        raise ValueError("unverified chapter sequence")
    items = list(groups(passages(book, len(book.chapters))))
    if not items:
        return None
    model = None
    tokenizer = None
    if encode is None:
        model = encoder("bge-m3")
        encode = model.encode
        tokenizer = getattr(model, "tokenizer", None)
    else:
        path = Path(get_settings().retrieval_dir) / "bge-m3" / "tokenizer.json"
        if path.is_file():
            try:
                from tokenizers import Tokenizer

                tokenizer = Tokenizer.from_file(str(path))
                tokenizer.enable_truncation(max_length=512)
            except ImportError:
                tokenizer = None
    if not status:
        with engine.begin() as db:
            db.execute(
                insert(catalog).values(
                    key=key,
                    book=book.id,
                    chapters=len(book.chapters),
                    size=len(items),
                    done=0,
                    tokens=0,
                    elapsed_ms=0,
                    ready=False,
                )
            )
    elif status.size != len(items):
        raise ValueError("inconsistent retrieval index")
    for start in range(status.done if status else 0, len(items), 96):
        began = time.perf_counter()
        batch = items[start : start + 96]
        texts = [passage_text(g) for g in batch]
        vectors = encode(texts)
        if vectors.shape != (len(batch), DIMENSION) or not np.isfinite(vectors).all():
            raise ValueError("invalid index embeddings")
        if tokenizer is not None:
            counts = sum(sum(t.attention_mask) for t in tokenizer.encode_batch(texts))
        elif model is not None and getattr(model, "last_tokens", 0) > 0:
            counts = int(model.last_tokens)
        else:
            counts = estimate_tokens(texts)
        rows = []
        for i, (group, value, vec) in enumerate(zip(batch, texts, vectors, strict=True), start):
            lex = Counter(words(value))
            rows.append(
                {
                    "key": key,
                    "seq": i,
                    "chapter": group[0].chapter,
                    "members": [asdict(p) for p in group],
                    "lex": dict(lex),
                    "length": sum(lex.values()),
                    "embedding": vec if engine.dialect.name == "postgresql" else vec.tobytes(),
                }
            )
        end = start + len(batch)
        with engine.begin() as db:
            lock = db.execute(
                update(catalog)
                .where(catalog.c.key == key, catalog.c.done == start)
                .values(
                    done=end,
                    tokens=catalog.c.tokens + counts,
                    ready=end == len(items),
                    elapsed_ms=catalog.c.elapsed_ms + int(1000 * (time.perf_counter() - began)),
                )
            )
            if not lock.rowcount:
                return state(key)
            db.execute(insert(chunks), rows)
    return state(key)


_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="book-index")
_lock = Lock()
_pending = set()


def _prepare(import_id):
    try:
        with SessionLocal() as db:
            book = db.scalar(
                select(BookImport)
                .options(defer(BookImport.chapters))
                .where(
                    BookImport.id == import_id,
                    BookImport.finalized_at.is_not(None),
                    BookImport.structure_requires_review.is_(False),
                )
            )
            if not book:
                return
            key = index_key(book)
            previous = state(key)
            if previous and previous.ready:
                return
            if not book.chapters:
                return
            db.expunge(book)
        status = build_index(book)
        if status and status.ready:
            with SessionLocal() as db:
                fresh = db.scalar(
                    select(BookImport)
                    .options(defer(BookImport.chapters))
                    .where(BookImport.id == import_id)
                )
                if not fresh or index_key(fresh) != key:
                    return
            with storage().begin() as db:
                stale = select(catalog.c.key).where(catalog.c.book == book.id, catalog.c.key != key)
                db.execute(delete(chunks).where(chunks.c.key.in_(stale)))
                db.execute(delete(catalog).where(catalog.c.book == book.id, catalog.c.key != key))
    except Exception as exc:  # noqa: BLE001 - optional background job boundary
        status_code = getattr(getattr(exc, "response", None), "status_code", None)
        log.warning(
            "Retrieval indexing deferred (%s%s)",
            type(exc).__name__,
            f" {status_code}" if status_code else "",
        )
    finally:
        with _lock:
            _pending.discard(import_id)


def schedule_index(import_id):
    if not get_settings().retrieval_enabled or not installed():
        return
    with _lock:
        if import_id in _pending:
            return
        _pending.add(import_id)
        _pool.submit(_prepare, import_id)


def warm_indexes():
    if not get_settings().retrieval_enabled or not installed():
        return
    with SessionLocal() as db:
        ids = list(
            db.scalars(
                select(BookImport.id)
                .where(
                    BookImport.finalized_at.is_not(None),
                    BookImport.structure_requires_review.is_(False),
                )
                .order_by(BookImport.size_bytes)
            )
        )
    for key in ids:
        schedule_index(key)
