"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, MessageSquarePlus, Pencil, Trash2 } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { Assistant } from "./use-book-assistant";

type Summary = { id: string; title: string; preview: string; updated_at: string; count: number };
type Page = { items: Summary[]; more: boolean };
type Edit = { id: string; action: "rename" | "delete"; title: string };

export function AssistantHistory({ chat, close }: { chat: Assistant; close: () => void }) {
  const [page, setPage] = useState<Page>({ items: [], more: false });
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<Edit | null>(null);
  const current = useRef<AbortController | null>(null);
  const { authorize } = chat;

  const load = useCallback(async (offset = 0) => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setPending(true);
    setError("");
    try {
      const access = await authorize(signal);
      const result = await apiRequest<Page>("/assistant/history", {
        method: "POST", signal, body: JSON.stringify({ ...access, offset }),
      });
      if (signal.aborted) return;
      setPage(previous => offset ? { ...result, items: [...previous.items, ...result.items] } : result);
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : "读取历史会话失败");
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }, [authorize]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => { window.clearTimeout(timer); current.current?.abort(); };
  }, [load]);

  async function save() {
    if (!edit || pending) return;
    const deleting = edit.action === "delete";
    const title = edit.title.trim();
    if (!deleting && !title) return;
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setPending(true);
    setError("");
    try {
      const access = await authorize(signal);
      await apiRequest(`/assistant/history/${encodeURIComponent(edit.id)}`, {
        method: deleting ? "DELETE" : "PATCH", signal,
        body: JSON.stringify(deleting ? access : { ...access, title }),
      });
      if (signal.aborted) return;
      if (deleting && chat.id === edit.id) chat.reset();
      setEdit(null);
      setPage(p => ({ ...p, items: deleting ? p.items.filter(i => i.id !== edit.id) :
        p.items.map(i => i.id === edit.id ? { ...i, title } : i) }));
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : "保存失败，请重试");
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }

  return (
    <section aria-label="本书历史会话" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-line/70 px-3 py-3">
        <button type="button" aria-label="返回对话" className="cursor-pointer rounded-full p-1 hover:bg-ink/5" onClick={close}>
          <ChevronLeft size={18} />
        </button>
        <h2 className="flex-1 text-sm font-semibold">历史会话</h2>
        <button type="button" className="flex cursor-pointer items-center gap-1 text-xs text-teal-archive"
          onClick={() => { chat.reset(); close(); }}>
          <MessageSquarePlus size={15} /> 新对话
        </button>
      </div>
      <p className="px-4 pt-3 text-xs leading-relaxed text-ink-muted">
        {chat.truthMode ? "真相模式 · 可查看本书全部问答和推理复盘。" :
          `显示截至第 ${chat.ceiling} 章的普通问答。真相复盘仅在真相模式中可见。`}
      </p>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 py-3">
        {page.items.map(item =>
          <div key={item.id} className={cn("flex flex-wrap items-center rounded-xl p-2",
            chat.id === item.id ? "bg-teal-archive/10" : "hover:bg-ink/[0.04]")}>
            <button type="button" className="min-w-0 flex-1 cursor-pointer space-y-1 px-1 text-left"
              disabled={pending || !!edit} aria-current={chat.id === item.id}
              onClick={() => { chat.select(item.id); close(); }}>
              <span className="block truncate text-[13px] font-semibold">{item.title}</span>
              {item.preview !== item.title && <span className="block truncate text-xs text-ink-muted">{item.preview}</span>}
              <span className="block text-[11px] text-ink-subtle">
                {chat.id === item.id && <span className="text-teal-archive">当前 · </span>}
                {item.count} 轮 · {new Date(item.updated_at).toLocaleString("zh-CN", {
                  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
                })}
              </span>
            </button>
            <button type="button" aria-label="重命名" title="重命名" disabled={pending || !!edit}
              onClick={() => setEdit({ ...item, action: "rename" })}
              className="cursor-pointer rounded-full p-2 text-ink-muted hover:bg-ink/10"><Pencil size={14} /></button>
            <button type="button" aria-label="删除会话" title="删除会话" disabled={pending || !!edit}
              onClick={() => setEdit({ ...item, action: "delete" })}
              className="cursor-pointer rounded-full p-2 text-ink-muted hover:bg-crimson/10 hover:text-crimson"><Trash2 size={14} /></button>
            {edit?.id === item.id && (
              <form className="mt-2 w-full space-y-2 px-1 text-xs" onSubmit={e => { e.preventDefault(); void save(); }}>
                {edit.action === "rename" ?
                  <input autoFocus maxLength={80} aria-label="会话名称" className="w-full rounded-lg border border-line bg-surface p-2"
                    value={edit.title} onChange={e => setEdit({ ...edit, title: e.target.value })} /> :
                  <p className="leading-relaxed text-crimson">将永久删除整段会话，包含当前隐藏的后续问答。确定删除吗？</p>}
                <div className="flex justify-end gap-4 py-1">
                  <button type="button" className="cursor-pointer" disabled={pending} onClick={() => { setEdit(null); setError(""); }}>取消</button>
                  <button type="submit" disabled={pending || !edit.title.trim()} className={cn("cursor-pointer font-medium",
                    edit.action === "rename" ? "text-teal-archive" : "text-crimson")}>
                    {edit.action === "rename" ? "保存" : "确认删除"}
                  </button>
                </div>
              </form>
            )}
          </div>)}
        {pending && <p role="status" className="p-4 text-center text-xs text-ink-muted">正在处理…</p>}
        {!pending && !error && !page.items.length && <p className="p-4 text-center text-xs text-ink-muted">当前范围内暂无会话</p>}
        {error && <p role="alert" className="p-3 text-xs text-crimson">{error}</p>}
        {!pending && !edit && (error || page.more) &&
          <button type="button" className="w-full cursor-pointer py-3 text-xs text-teal-archive"
            onClick={() => void load(error ? 0 : page.items.length)}>{error ? "重试" : "加载更多"}</button>}
      </div>
      <p className="border-t border-line/70 px-4 py-3 text-[11px] text-ink-muted">
        {chat.guest ? "访客记录仅限当前浏览器，清除 Cookie 后将无法找回。" : "记录随账号保存，仅在本书当前版本中可见。"}
      </p>
    </section>
  );
}
