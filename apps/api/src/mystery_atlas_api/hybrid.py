"""Chapter-first BM25, BGE-M3, verified graph evidence, rank fusion and cross-encoding."""

import hashlib
import heapq
import json
import logging
import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from functools import lru_cache

import httpx
import numpy as np
import redis
from sqlalchemy import Text, cast, func, select
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.exc import SQLAlchemyError

from .assistant_context import Passage, passages
from .config import get_settings
from .local_models import encoder, installed, passage_text, rerank_enabled
from .retrieval_index import chunks, index_key, schedule_index, state, storage, words

log = logging.getLogger(__name__)


def resolve(book):
    if not get_settings().retrieval_enabled or not installed():
        return None
    try:
        info = state(index_key(book))
    except (OSError, SQLAlchemyError, ValueError) as exc:
        log.warning("Index unavailable (%s)", type(exc).__name__)
        return None
    if not info or not info.ready or info.done != info.size:
        book._indexing = True
        schedule_index(book.id)
        return None
    return info


def bm25(rows, n, avg, terms):
    df = Counter()
    for _, _, lex in rows:
        df.update(terms.intersection(lex))
    weights = {t: math.log1p((n - f + 0.5) / (f + 0.5)) for t, f in df.items()}
    scores = {}
    for seq, l, lex in rows:
        norm = 1.2 * (0.25 + 0.75 * l / max(1, avg))
        score = sum(weights[t] * lex[t] * 2.2 / (lex[t] + norm) for t in terms.intersection(lex))
        if score > 0:
            scores[seq] = score
    return heapq.nlargest(64, scores, key=scores.get)


def fuse(*lists):
    result = defaultdict(float)
    for ranking in lists:
        for rank, seq in enumerate(dict.fromkeys(ranking)):
            result[seq] += 1 / (60 + rank + 1)
    return sorted(result, key=result.get, reverse=True)


@lru_cache(maxsize=1)
def cache():
    return redis.Redis.from_url(
        get_settings().retrieval_redis_url or get_settings().redis_url,
        socket_connect_timeout=0.25,
        socket_timeout=0.35,
        decode_responses=True,
    )


def cache_key(*values):
    return (
        "atlas:search:v5:"
        + hashlib.sha256(
            json.dumps(values, ensure_ascii=False, sort_keys=True).encode()
        ).hexdigest()
    )


def read_cache(key):
    if not get_settings().retrieval_redis:
        return None
    try:
        ids = json.loads(cache().get(key) or "null")
        if (
            isinstance(ids, list)
            and 0 < len(ids) <= 80
            and all(type(v) is int and v >= 0 for v in ids)
        ):
            return ids
    except (redis.RedisError, ValueError):
        return None
    return None


@dataclass
class Search:
    key: str
    ceiling: int
    truth: bool
    size: int
    index_tokens: int | None

    def scope(self):
        return (chunks.c.key == self.key, chunks.c.chapter.between(1, self.ceiling))

    def fetch(self, ids):
        with storage().connect() as db:
            rows = db.execute(
                select(chunks.c.seq, chunks.c.members).where(*self.scope(), chunks.c.seq.in_(ids))
            )
            return {
                i: [Passage(**p) for p in group]
                for i, group in rows
                if all(1 <= p["chapter"] <= self.ceiling for p in group)
            }

    def with_evidence(self, ranked, hints):
        if not self.truth:
            raise ValueError("full-book evidence requires truth mode")
        if self.size <= 120:
            ids = range(self.size)
        else:
            # Keep a continuous ending, including the explanation after the reveal.
            ids = set(range(max(0, self.size - 96), self.size))
            ids.update(range(4))
            if hints:
                with storage().connect() as db:
                    for i, ch, group in db.execute(
                        select(chunks.c.seq, chunks.c.chapter, chunks.c.members).where(
                            *self.scope(), chunks.c.chapter.in_(list(hints))
                        )
                    ):
                        if any(q in p["text"] for q in hints[ch] for p in group):
                            ids.update((i - 1, i, i + 1))
        docs = self.fetch(ids)
        # Document order also preserves the order of overlapping windows within a block.
        passages = dict.fromkeys(p for i in sorted(docs) for p in docs[i])
        passages.update(dict.fromkeys(ranked))
        return sorted(passages, key=lambda p: (p.chapter, p.block))

    def match(self, query, expanded, hints):
        pg = storage().dialect.name == "postgresql"
        try:
            vec = encoder("bge-m3").encode([query])[0]
        except (httpx.HTTPError, ValueError, TypeError) as exc:
            log.warning("Embedding lookup unavailable (%s)", type(exc).__name__)
            vec = None
        terms = set(list(dict.fromkeys(words(query + " " + expanded)))[:96])
        terms.difference_update(
            [
                "a",
                "an",
                "the",
                "and",
                "is",
                "to",
                "did",
                "of",
                "for",
                "in",
                "on",
                "with",
                "it",
                "was",
                "he",
                "she",
                "has",
                "his",
                "her",
                "what",
                "by",
                "that",
                "at",
                "when",
                "why",
                "how",
                "does",
                "or",
                "as",
                "from",
                "who",
                "are",
                "were",
                "you",
                "i",
                "they",
                "do",
                "about",
                "this",
            ]
        )
        scope = self.scope()
        with storage().connect() as db:
            n, avg = db.execute(select(func.count(), func.avg(chunks.c.length)).where(*scope)).one()
            lex = select(chunks.c.seq, chunks.c.length, chunks.c.lex).where(*scope)
            if pg:
                lex = lex.where(chunks.c.lex.op("?|")(cast(sorted(terms), ARRAY(Text()))))
                if vec is not None:
                    distance = chunks.c.embedding.cosine_distance(vec)
                    dense = list(
                        db.scalars(
                            select(chunks.c.seq)
                            .where(*scope)
                            .order_by(distance, chunks.c.seq)
                            .limit(64)
                        )
                    )
                else:
                    dense = []
            else:
                if vec is not None:
                    sims = {
                        i: float(np.frombuffer(raw, dtype=np.float32) @ vec)
                        for i, raw in db.execute(
                            select(chunks.c.seq, chunks.c.embedding).where(*scope)
                        )
                    }
                    dense = heapq.nlargest(64, sims, key=sims.get)
                else:
                    dense = []
            sparse = bm25(list(db.execute(lex)), n, float(avg or 1), terms)
            graph = []
            if hints:
                for i, ch, group in db.execute(
                    select(chunks.c.seq, chunks.c.chapter, chunks.c.members)
                    .where(*scope, chunks.c.chapter.in_(list(hints)))
                    .order_by(chunks.c.seq)
                ):
                    if any(q in p["text"] for q in hints[ch] for p in group):
                        graph.append(i)
                        if len(graph) >= 64:
                            break
        return sparse, dense, graph

    def sample_chapters(self, max_items: int = 24) -> list[Passage]:
        """Evenly sample representative passages across chapters 1..ceiling."""
        with storage().connect() as db:
            rows = list(
                db.execute(
                    select(chunks.c.chapter, chunks.c.seq, chunks.c.members)
                    .where(*self.scope())
                    .order_by(chunks.c.chapter, chunks.c.seq)
                )
            )
        by_chapter: dict[int, list[list[dict]]] = defaultdict(list)
        for ch, _, group in rows:
            if 1 <= ch <= self.ceiling and all(1 <= p["chapter"] <= self.ceiling for p in group):
                by_chapter[ch].append(group)
        if not by_chapter:
            return []
        chapters = sorted(by_chapter)
        per_chapter = max(1, max_items // len(chapters))
        picked: list[Passage] = []
        for ch in chapters:
            groups = by_chapter[ch]
            if len(groups) <= per_chapter:
                chosen = groups
            elif per_chapter == 1:
                chosen = [groups[0]]
            else:
                step = max(1, (len(groups) - 1) // (per_chapter - 1))
                chosen = [groups[min(i * step, len(groups) - 1)] for i in range(per_chapter)]
            for group in chosen:
                for p in group[:2]:
                    picked.append(Passage(**p))
        return list(dict.fromkeys(picked))[: max_items * 2]

    def rank(self, question, expanded, anchors, wide=False, previous=None):
        hints = {ch: sorted(hits)[:24] for ch, hits in anchors.items() if 1 <= ch <= self.ceiling}
        digest = cache_key(
            self.key,
            self.ceiling,
            self.truth,
            question,
            previous if previous is not None else expanded,
            hints,
            wide,
        )
        ids = read_cache(digest)
        if ids is None:
            query = question[:600]
            sparse, dense, graph = self.match(query, expanded, hints)
            merged = fuse(sparse, dense, graph)
            # Guarantee representation of each independent channel in the reranker.
            head = list(dict.fromkeys(sparse[:2] + dense[:2] + graph[:1] + merged))[
                : (10 if wide else 6)
            ]
            docs = self.fetch(head)
            head = [i for i in head if i in docs]
            if not head:
                return []
            reranked = []
            if rerank_enabled():
                pairs = [
                    ((query + " " + expanded[-180:])[:400], passage_text(docs[i])) for i in head
                ]
                try:
                    scores = encoder("reranker").encode(pairs, batch=6).reshape(-1)
                    reranked = [head[i] for i in np.argsort(-scores)]
                except (httpx.HTTPError, ValueError, TypeError) as exc:
                    log.warning("Rerank lookup unavailable (%s)", type(exc).__name__)
            ids = list(dict.fromkeys(reranked + merged))[:60]
            if get_settings().retrieval_redis:
                try:
                    cache().setex(digest, 1800, json.dumps(ids))
                except redis.RedisError:
                    pass
        top = ids[: (36 if wide else 18)]
        lookup = self.fetch({i + delta for i in top for delta in (-1, 0, 1)})
        ordered = []
        for rank, i in enumerate(top):
            if i not in lookup:
                continue
            ordered.append(i)
            if rank < 2:
                ordered.extend(
                    k
                    for k in [i - 1, i + 1]
                    if k in lookup and lookup[k][0].chapter == lookup[i][0].chapter
                )
        ranked = list(dict.fromkeys(p for i in dict.fromkeys(ordered) for p in lookup[i]))
        # Numerical answers often occur several paragraphs after a named offer.
        if ranked and re.search(
            r"多少|价钱|总计|金额|几[个次年天]|how (?:many|much)|price", question, re.IGNORECASE
        ):
            evidence = Counter(lookup[i][0].chapter for i in top[:14] if i in lookup)
            chapters = list(
                dict.fromkeys([ranked[0].chapter] + [c for c, _ in evidence.most_common(3)])
            )
            with storage().connect() as db:
                rows = db.execute(
                    select(chunks.c.members)
                    .where(*self.scope(), chunks.c.chapter.in_(chapters))
                    .order_by(chunks.c.seq)
                )
                candidates = [
                    Passage(**p) for (group,) in rows for p in group if p["chapter"] in chapters
                ]
            extra = number_evidence(candidates, question, expanded, evidence)
            ranked = list(dict.fromkeys(ranked[:3] + extra + ranked[3:]))
        return ranked


def candidates(book, ceiling, truth):
    info = getattr(book, "_search_ready", None)
    if info:
        with storage().connect() as db:
            n = db.scalar(
                select(func.count())
                .select_from(chunks)
                .where(chunks.c.key == info.key, chunks.c.chapter <= ceiling)
            )
        if n:
            return Search(info.key, ceiling, truth, n, info.tokens if truth else None)
    return passages(book, ceiling)


NUMBER = re.compile(
    r"\d+(?:[.,]\d+)*|[零一二三四五六七八九十百千万亿两]+|"
    r"\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|\w+ty|hundred|thousand|million|billion)\b",
    re.IGNORECASE,
)
SUM = re.compile(
    r"一共|加上|总共|共计|一并|总额|合计|累计|\b(?:total|sum|altogether|combined|plus|make|amount|another|more)\b",
    re.IGNORECASE,
)


def number_evidence(candidates, question, expanded, evidence):
    """Retain individual amounts and their aggregation across paragraphs and chapters."""
    terms = set(words(question + " " + expanded))
    specific = {term for term in terms if not term.isascii() or len(term) >= 5}
    totals = bool(SUM.search(question))

    def weight(p):
        figures = len(NUMBER.findall(p.text))
        matches = len(specific.intersection(words(p.text)))
        if not figures:
            return 0
        return (
            min(evidence[p.chapter], 5)
            + 2 * min(matches, 4)
            + min(figures, 9)
            + (5 if totals and figures >= 2 and SUM.search(p.text) else 0)
        )

    return heapq.nlargest(8, (p for p in candidates if NUMBER.search(p.text)), key=weight)
