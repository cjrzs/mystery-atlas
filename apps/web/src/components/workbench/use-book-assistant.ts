"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest, type ReaderBook } from "@/lib/api";
import { changed } from "../point-balance";
import { streamAnswer, type AnswerPart, type Citation } from "@/lib/book-assistant";

type Turn = { id: string; through_chapter: number; truth_mode: boolean; question: string; parts: AnswerPart[] };
type Thread = { id?: string; conversation?: string; turns: Turn[]; more: boolean };
type Chat = Thread & {
  scope: string;
  draft: string;
  loading: boolean;
  busy: boolean;
  error: string;
};

function empty(scope: string, loading = false): Chat {
  return { scope, loading, draft: "", turns: [], more: false, busy: false, error: "" };
}

function remember(key: string, id: string) {
  try {
    sessionStorage.setItem(key, id);
  } catch {
    // The selected row is optional. Chat content lives exclusively on the server.
  }
}

function selected(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function useBookAssistant({
  enabled, book, itemId, userId, ceiling, grant, truthGrant, confirmed, progress, ready, onCite,
}: {
  enabled: boolean;
  book: ReaderBook | null;
  itemId: string | null;
  userId?: string;
  ceiling: number;
  grant: () => string | undefined;
  truthGrant: string;
  confirmed: boolean;
  progress: Promise<boolean> | null;
  ready: boolean;
  onCite: (source: Citation) => void;
}) {
  const truthMode = Boolean(truthGrant);
  const normalKey = JSON.stringify(["assistant", userId, book?.edition_id, book?.structure_version]);
  const owner = truthMode ? normalKey + ":truth" : normalKey;
  const scope = JSON.stringify([owner, itemId, ceiling]);
  const [chat, setChat] = useState(() => empty(scope, true));
  const active = useRef<AbortController | null>(null);

  // Drop every prior text, title and draft before the first render at a new horizon.
  if (chat.scope !== scope) setChat(empty(scope, true));
  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, [scope]);

  const authorize = useCallback(async (signal: AbortSignal) => {
    if (!book) throw new Error("正在读取书籍");
    if (progress && !(await progress)) throw new Error("阅读进度同步失败，请重新打开本书");
    signal.throwIfAborted();
    const access = { edition_id: book.edition_id, slug: book.work_slug,
      item_id: userId ? itemId : null, through_chapter: ceiling, truth_mode: truthMode };
    if (truthGrant) return { ...access, grant: truthGrant };
    const permission = confirmed ? await apiRequest<{ grant: string }>("/assistant/confirm", {
      method: "POST", signal, body: JSON.stringify(access),
    }) : undefined;
    return { ...access, grant: permission?.grant ?? (userId ? undefined : grant()) };
  }, [book, ceiling, confirmed, grant, itemId, progress, userId, truthGrant, truthMode]);

  const read = useCallback(async (signal: AbortSignal, id?: string, before?: string) => {
    const access = await authorize(signal);
    const result = await apiRequest<Thread | null>("/assistant/history/open", {
      method: "POST", signal, body: JSON.stringify({ ...access, id, before }),
    });
    signal.throwIfAborted();
    if (result?.turns.some(t => (!truthMode && t.truth_mode) || t.through_chapter > ceiling ||
        t.parts.some(p => p.sources.some(s => s.chapter > t.through_chapter)))) {
      throw new Error("会话范围已变化，请刷新后重试");
    }
    return result;
  }, [authorize, ceiling, truthMode]);

  useEffect(() => {
    if (!enabled || !ready || !chat.loading) return;
    const controller = new AbortController();
    const { signal } = controller;
    const id = selected(owner) ?? (truthMode ? selected(normalKey) : null);
    async function restore() {
      try {
        const result = id === "new" ? null : await read(signal, id ?? undefined);
        if (signal.aborted) return;
        if (result?.id) remember(owner, result.id);
        setChat({ ...empty(scope), ...result });
      } catch (error) {
        if (signal.aborted) return;
        const hidden = error instanceof ApiError && error.status === 404;
        setChat({ ...empty(scope), error: hidden ? "" : "加载会话失败，请从历史会话重新打开" });
      }
    }
    const timer = window.setTimeout(restore, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, ready, chat.loading, owner, normalKey, truthMode, scope, read]);

  function reset() {
    active.current?.abort();
    active.current = null;
    remember(owner, "new");
    setChat(empty(scope));
  }

  async function earlier() {
    if (active.current || !chat.id || !chat.more) return;
    const controller = new AbortController();
    active.current = controller;
    try {
      const result = await read(controller.signal, chat.id, chat.turns[0].id);
      if (result && !controller.signal.aborted) {
        setChat(current => ({ ...current, more: result.more, turns: [...result.turns, ...current.turns] }));
      }
    } catch {
      if (!controller.signal.aborted) setChat(current => ({ ...current, error: "读取更早的消息失败" }));
    } finally {
      if (active.current === controller) active.current = null;
    }
  }

  async function send(source?:string) {
    const question = chat.draft.trim();
    if (!book || !ready || chat.loading || !question || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const parts: AnswerPart[] = [];
    function publish(saved?: Awaited<ReturnType<typeof streamAnswer>>) {
      if (signal.aborted) return;
      const turn = { id: saved?.turn_id ?? "pending", through_chapter: ceiling, truth_mode: truthMode, question, parts: [...parts] };
      setChat({ ...chat, draft: "", error: "", busy: !saved, turns: [...chat.turns, turn],
        id: saved?.id ?? chat.id, conversation: saved?.conversation ?? chat.conversation });
    }
    publish();
    try {
      const access = await authorize(signal);
      const saved = await streamAnswer({
        ...access, question, model_source:source, conversation: chat.conversation,
      }, signal, part => {
        parts.push(part);
        publish();
      });
      signal.throwIfAborted();
      remember(owner, saved.id);
      publish(saved);
      changed();
    } catch (error) {
      if (active.current !== controller) return;
      setChat({ ...chat, busy: false,
        error: signal.aborted ? "已停止生成" : error instanceof Error ? error.message : "连接中断，请重试" });
    } finally {
      if (active.current === controller) active.current = null;
    }
  }

  return {
    ...chat, truthMode, ready: ready && !chat.loading, ceiling, guest: !userId, authorize, onCite, send, reset, earlier,
    select: (id: string) => {
      active.current?.abort();
      active.current = null;
      remember(owner, id);
      setChat(empty(scope, true));
    },
    setDraft: (draft: string) => setChat(current => ({ ...current, draft })),
    stop: () => active.current?.abort(),
  };
}

export type Assistant = ReturnType<typeof useBookAssistant>;
