"""Incremental snapshots. Only a small manifest stays in analysis_jobs."""

from __future__ import annotations

import json
from itertools import islice
from typing import Any, get_args

from pydantic import BaseModel, TypeAdapter
from sqlalchemy import bindparam, delete, insert, select, update

from .contracts import AnalysisCheckpoint, ChapterAnalysis

TABLE = "analysis_checkpoint_items"
MAPS = {
    "chapter_work",
    "part_batches",
    "claim_merge_batches",
    "claim_audit_batches",
    "case_batches",
    "case_reviews",
    "clue_batches",
    "editorial_batches",
}
SEQUENCES = {"chapters", "calls", "parts"}
HEADER = {"engine_key", "elapsed_ms"}


def _entries(name, value):
    if name in MAPS:
        return value
    if name == "chapters":
        result = {str(ch.chapter_number): ch for ch in value}
        if len(result) != len(value):
            raise ValueError("duplicate chapter in checkpoint")
        return result
    if name in SEQUENCES:
        return {str(i): item for i, item in enumerate(value)}
    return {"": value}


def _encode(value):
    if isinstance(value, BaseModel):
        return value.model_dump_json()
    if isinstance(value, set):
        value = sorted(value)
    return json.dumps(value, ensure_ascii=False, default=lambda v: v.model_dump(mode="json"))


def _changes(previous, current):
    for name in AnalysisCheckpoint.model_fields.keys() - HEADER:
        value = getattr(current, name)
        if previous is not None and value is getattr(previous, name):
            continue
        if name == "calls" and previous is not None:
            start = len(previous.calls)
            if len(value) < start:
                raise ValueError("analysis usage cannot shrink")
            for i in range(start, len(value)):
                yield name, str(i), _encode(value[i])
            continue
        before = _entries(name, getattr(previous, name)) if previous is not None else {}
        after = _entries(name, value)
        for key in before.keys() - after.keys():
            yield name, key, None
        for key, obj in after.items():
            if key not in before or before[key] is not obj:
                yield name, key, _encode(obj)


def save_incremental(conn, jobs, items, job_id, current, previous, metadata):
    """Change the manifest and its referenced rows in the same transaction."""
    if previous is None:
        conn.execute(delete(items).where(items.c.job_id == job_id))
    changes = _changes(previous, current)
    while batch := list(islice(changes, 32)):
        if previous is not None:
            conn.execute(
                delete(items).where(
                    items.c.job_id == job_id,
                    items.c.section == bindparam("section_name"),
                    items.c.item_key == bindparam("slot"),
                ),
                [{"section_name": n, "slot": k} for n, k, _ in batch],
            )
        rows = [
            dict(job_id=job_id, section=n, item_key=k, payload=data)
            for n, k, data in batch
            if data is not None
        ]
        if rows:
            conn.execute(insert(items), rows)
    counts = {
        name: len(getattr(current, name)) if name in MAPS | SEQUENCES else 1
        for name in AnalysisCheckpoint.model_fields.keys() - HEADER
    }
    summary = {
        **metadata,
        "checkpoint": {
            "engine_key": current.engine_key,
            "elapsed_ms": current.elapsed_ms,
            "item_counts": counts,
        },
    }
    changed = conn.execute(update(jobs).where(jobs.c.id == job_id).values(result_summary=summary))
    if changed.rowcount != 1:
        raise LookupError("checkpoint job disappeared")


def read_incremental(conn, items, job_id: str, manifest: dict[str, Any]) -> AnalysisCheckpoint:
    expected = manifest["item_counts"]
    if not isinstance(expected, dict) or not manifest.get("engine_key"):
        raise ValueError("invalid checkpoint manifest")
    fields = AnalysisCheckpoint.model_fields
    result = AnalysisCheckpoint(
        engine_key=manifest["engine_key"], elapsed_ms=manifest["elapsed_ms"]
    )
    counts = dict.fromkeys(expected, 0)
    for name, size in expected.items():
        if type(size) is not int or size < 0 or name not in fields or name in HEADER:
            raise ValueError("invalid checkpoint length")
        if name not in MAPS | SEQUENCES and size != 1:
            raise ValueError("invalid checkpoint record count")
    adapters = {}
    ordered = {"calls": {}, "parts": {}}
    rows = conn.execute(
        select(items.c.section, items.c.item_key, items.c.payload)
        .where(items.c.job_id == job_id)
        .execution_options(yield_per=32)
    )
    for name, key, payload in rows:
        if name not in fields or name not in counts or name in HEADER:
            raise ValueError("unexpected checkpoint field")
        counts[name] += 1
        if name == "chapters":
            chapter = ChapterAnalysis.model_validate_json(payload)
            if str(chapter.chapter_number) != key:
                raise ValueError("checkpoint chapter mismatch")
            result.chapters.append(chapter)
        elif name in MAPS or name in ordered:
            if name not in adapters:
                adapters[name] = TypeAdapter(get_args(fields[name].annotation)[-1])
            value = adapters[name].validate_json(payload)
            if name in ordered:
                ordered[name][key] = value
            else:
                getattr(result, name)[key] = value
        else:
            if key:
                raise ValueError("unexpected checkpoint item")
            setattr(result, name, TypeAdapter(fields[name].annotation).validate_json(payload))
    if counts != expected or not {"chapters", "parts", "calls"}.issubset(counts):
        raise ValueError("断点数据缺失，已停止分析，避免重复调用模型。")
    result.chapters.sort(key=lambda c: c.chapter_number)
    for name, values in ordered.items():
        setattr(result, name, [values[str(i)] for i in range(len(values))])
    return result


def _json_fragments(obj):
    if isinstance(obj, list):
        yield "["
        for index, item in enumerate(obj):
            if index:
                yield ","
            yield _encode(item)
        yield "]"
    elif isinstance(obj, dict):
        yield "{"
        for index, (name, item) in enumerate(obj.items()):
            if index:
                yield ","
            yield json.dumps(name) + ":"
            yield from _json_fragments(item)
        yield "}"
    else:
        yield _encode(obj)


def report_value(conn, report, graph, counts):
    """Assemble the existing JSON format in SQL using bounded client-side chunks."""
    from sqlalchemy import literal_column, text

    fields = {name: getattr(report, name) for name in type(report).model_fields}
    fields["persistence"] = counts
    if graph is not None:
        fields["knowledge_graph"] = {n: getattr(graph, n) for n in type(graph).model_fields}
    if conn.dialect.name != "postgresql":
        from sqlalchemy import Text, literal

        return literal("".join(_json_fragments(fields)), type_=Text)
    conn.execute(text("CREATE TEMP TABLE atlas_report_chunks (seq int, chunk text) ON COMMIT DROP"))
    stmt = text("INSERT INTO atlas_report_chunks VALUES (:seq, :chunk)")
    buffer = []
    size = seq = 0
    for fragment in _json_fragments(fields):
        buffer.append(fragment)
        size += len(fragment)
        if size >= 256_000:
            conn.execute(stmt, {"seq": seq, "chunk": "".join(buffer)})
            buffer.clear()
            seq += 1
            size = 0
    if buffer:
        conn.execute(stmt, {"seq": seq, "chunk": "".join(buffer)})
    return literal_column(
        "(SELECT string_agg(chunk, '' ORDER BY seq)::json FROM pg_temp.atlas_report_chunks)"
    )
