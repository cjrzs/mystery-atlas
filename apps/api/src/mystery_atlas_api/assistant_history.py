"""One book import represents one edition. Only visible turns may influence history."""

from dataclasses import dataclass
from datetime import UTC

from fastapi import HTTPException
from sqlalchemy import delete, func, select, update
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, aliased

from .assistant_tokens import issue, verify
from .assistant_usage import active_meter, scope_filter, usage_view
from .models import AssistantConversation as Conversation
from .models import AssistantTurn as Turn
from .models import AssistantUsage, BookImport

PAGE_SIZE = 20
TURN_PAGE_SIZE = 30


def checked_parts(parts: list, ceiling: int, truth_mode: bool = False) -> list:
    """Reject malformed or out-of-scope citations before display, replay and inference."""
    if not isinstance(parts, list) or not parts:
        raise HTTPException(409, "无法核对回答内容")
    for part in parts:
        if (
            not isinstance(part, dict)
            or not isinstance(part.get("text"), str)
            or not isinstance(part.get("sources"), list)
        ):
            raise HTTPException(409, "无法核对回答内容")
        if not truth_mode and (
            part.get("report_used") or part.get("section") or part.get("report_title")
        ):
            raise HTTPException(409, "该内容只在真相模式下可见")
        for ref in part["sources"]:
            if (
                not isinstance(ref, dict)
                or type(ref.get("chapter")) is not int
                or not 1 <= ref["chapter"] <= ceiling
                or type(ref.get("block")) is not int
                or ref["block"] < 1
                or not isinstance(ref.get("text"), str)
            ):
                raise HTTPException(409, "引用超出提问时的阅读范围")
    return parts


@dataclass(frozen=True)
class Reading:
    book: BookImport
    user_id: str | None
    guest_id: str | None
    ceiling: int
    truth_mode: bool = False

    @property
    def chapter_count(self):
        index = getattr(self.book, "_search_ready", None)
        return index.chapters if index else len(self.book.chapters)

    @property
    def reader(self) -> str:
        return self.user_id or f"guest:{self.guest_id}"

    def filters(self):
        return (
            Conversation.user_id == self.user_id,
            Conversation.guest_id == self.guest_id,
            Conversation.import_id == self.book.id,
            Conversation.structure_version == (self.book.structure_version or ""),
        )

    def visible(self):
        within = Turn.through_chapter.between(1, self.ceiling)
        if self.truth_mode:
            return within
        # Older clients did not distinguish confirmation from reading the last chapter.
        legacy_safe = Turn.truth_mode.is_(None) & (Turn.through_chapter < self.chapter_count)
        return within & (Turn.truth_mode.is_(False) | legacy_safe)

    def conversation(self, db: Session, conversation_id: str, *, lock: bool = False):
        statement = select(Conversation).where(
            *self.filters(),
            Conversation.id == conversation_id,
            select(Turn.id).where(Turn.conversation_id == Conversation.id, self.visible()).exists(),
        )
        row = db.scalar(statement.with_for_update() if lock else statement)
        if row is None:
            raise HTTPException(404, "该会话在当前阅读范围内不可用")
        return row

    def cursor(self, row: Conversation, last: Turn) -> str:
        # The browser receives a pointer, never a copy of invisible turns or their count.
        return issue(
            self.book,
            self.reader,
            self.ceiling,
            "chat",
            thread=row.id,
            tail=last.id,
            truth_mode=self.truth_mode,
        )

    def summaries(self, db: Session, offset: int = 0, limit: int = PAGE_SIZE):
        bounds = (
            select(
                Turn.conversation_id.label("thread"),
                func.min(Turn.position).label("first"),
                func.max(Turn.position).label("last"),
                func.count().label("total"),
            )
            .join(Conversation, Conversation.id == Turn.conversation_id)
            .where(*self.filters(), self.visible())
            .group_by(Turn.conversation_id)
            .subquery()
        )
        first, last = aliased(Turn), aliased(Turn)
        rows = db.execute(
            select(
                Conversation.id,
                Conversation.title,
                Conversation.title_chapter,
                Conversation.title_truth_mode,
                first.question,
                last.question,
                last.created_at,
                bounds.c.total,
            )
            .join(bounds, Conversation.id == bounds.c.thread)
            .join(
                first,
                (first.conversation_id == bounds.c.thread) & (first.position == bounds.c.first),
            )
            .join(
                last, (last.conversation_id == bounds.c.thread) & (last.position == bounds.c.last)
            )
            .order_by(last.created_at.desc(), Conversation.id.desc())
            .offset(offset)
            .limit(limit)
        )
        return [
            {
                "id": key,
                "title": title
                if (
                    title
                    and chapter
                    and chapter <= self.ceiling
                    and (
                        self.truth_mode
                        or truth is False
                        or (truth is None and chapter < self.chapter_count)
                    )
                )
                else initial[:40],
                "preview": latest[:80],
                "updated_at": when if when.tzinfo else when.replace(tzinfo=UTC),
                "count": total,
            }
            for key, title, chapter, truth, initial, latest, when, total in rows
        ]

    def detail(self, db: Session, conversation_id: str | None, before: str | None):
        if conversation_id is None:
            newest = self.summaries(db, limit=1)
            if not newest:
                return None
            conversation_id = newest[0]["id"]
        row = self.conversation(db, conversation_id)
        query = select(Turn).where(Turn.conversation_id == row.id, self.visible())
        if before:
            position = db.scalar(query.with_only_columns(Turn.position).where(Turn.id == before))
            if position is None:
                raise HTTPException(404, "未找到这条消息")
            query = query.where(Turn.position < position)
        rows = list(db.scalars(query.order_by(Turn.position.desc()).limit(TURN_PAGE_SIZE + 1)))
        if not rows:
            raise HTTPException(404, "未找到可见的对话记录")
        ledger = {
            item.turn_id: usage_view(item)
            for item in db.scalars(
                select(AssistantUsage).where(
                    *scope_filter(self),
                    AssistantUsage.conversation_id == row.id,
                    AssistantUsage.turn_id.in_([turn.id for turn in rows]),
                )
            )
        }
        return {
            "id": row.id,
            "conversation": None if before else self.cursor(row, rows[0]),
            "more": len(rows) > TURN_PAGE_SIZE,
            "turns": [
                {
                    "id": t.id,
                    "usage": ledger.get(t.id),
                    "question": t.question,
                    "parts": checked_parts(t.parts, t.through_chapter, self.truth_mode),
                    "through_chapter": t.through_chapter,
                    "truth_mode": t.truth_mode is True
                    or (t.truth_mode is None and t.through_chapter == self.chapter_count),
                }
                for t in reversed(rows[:TURN_PAGE_SIZE])
            ],
        }

    def context(self, db: Session, token: str | None):
        if not token:
            return None, []
        previous = verify(token, self.book, self.reader, "chat")
        if (
            previous["ceiling"] > self.ceiling
            or not previous.get("thread")
            or previous.get("truth_mode", False) != self.truth_mode
        ):
            raise HTTPException(409, "请重新打开当前章节可见的会话")
        row = self.conversation(db, previous["thread"])
        turns = list(
            db.scalars(
                select(Turn)
                .where(Turn.conversation_id == row.id, self.visible())
                .order_by(Turn.position.desc())
                .limit(6)
            )
        )
        if not turns or previous.get("tail") != turns[0].id:
            raise HTTPException(409, "会话已更新，请重新打开后提问")
        history = [
            {
                "question": t.question,
                "answer": "\n".join(
                    p["text"]
                    for p in checked_parts(t.parts, t.through_chapter, self.truth_mode)
                    if not p.get("report_title")
                ),
            }
            for t in reversed(turns)
        ]
        return (row.id, row.last_position), history

    def save(self, bind: Engine, expected: tuple[str, int] | None, question: str, parts: list):
        # Persist the entire verified exchange atomically. An old stream cannot revive a
        # deleted conversation or silently append after another tab changed its context.
        with Session(bind, expire_on_commit=False) as db, db.begin():
            if expected:
                key, position = expected
                row = self.conversation(db, key, lock=True)
                changed = db.execute(
                    update(Conversation)
                    .where(
                        Conversation.id == key,
                        *self.filters(),
                        Conversation.last_position == position,
                    )
                    .values(last_position=position + 1)
                )
                if changed.rowcount != 1:
                    raise HTTPException(409, "会话已更新，请重新打开后提问")
            else:
                row = Conversation(
                    user_id=self.user_id,
                    guest_id=self.guest_id,
                    import_id=self.book.id,
                    structure_version=self.book.structure_version or "",
                    last_position=1,
                )
                db.add(row)
                db.flush()
            turn = Turn(
                conversation_id=row.id,
                position=row.last_position,
                truth_mode=self.truth_mode,
                through_chapter=self.ceiling,
                question=question,
                parts=parts,
            )
            db.add(turn)
            db.flush()
            result = {"conversation": self.cursor(row, turn), "id": row.id, "turn_id": turn.id}
            meter = active_meter.get()
            if meter:
                record = meter.record(self, "completed", row.id, turn.id)
                db.add(record)
                result["usage"] = usage_view(record)
            return result

    def remove(self, db: Session, conversation_id: str) -> None:
        row = self.conversation(db, conversation_id, lock=True)
        # SQLite development databases may have foreign key enforcement disabled.
        db.execute(delete(Turn).where(Turn.conversation_id == row.id))
        db.delete(row)
        db.commit()
