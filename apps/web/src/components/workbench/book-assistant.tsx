"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, BookOpen, Gauge, History, MessageSquarePlus, ShieldAlert, ShieldCheck, Square } from "lucide-react";
import { AssistantUsage, UsageDetail } from "./assistant-usage";
import { AssistantHistory } from "./assistant-history";
import type { AnswerPart } from "@/lib/book-assistant";
import type { Assistant } from "./use-book-assistant";

export function BookAssistant({ chat, title }: { chat: Assistant; title: string }) {
  const [usage, setUsage] = useState(false);
  const [history, setHistory] = useState(false);
  const previousHeight = useRef(0);
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    const node = log.current;
    if (!node) return;
    if (previousHeight.current) {
      node.scrollTop = node.scrollHeight - previousHeight.current;
      previousHeight.current = 0;
    } else if (follow.current) node.scrollTop = node.scrollHeight;
  }, [chat.turns, chat.error, history, usage]);

  if (usage) return <AssistantUsage chat={chat} close={() => setUsage(false)} />;
  if (history) return <AssistantHistory chat={chat} close={() => { follow.current = true; setHistory(false); }} />;

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-line/70 px-3 py-3">
        {chat.truthMode ? <ShieldAlert className="shrink-0 text-crimson" size={21} /> :
          <ShieldCheck className="shrink-0 text-teal-archive" size={21} />}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold">{title}助手</h2>
          {chat.truthMode ? <p className="text-[11px] font-medium text-crimson">真相模式 · 全书推理复盘</p> :
            <p className="text-[11px] text-ink-muted">仅依据第 1 至 {chat.ceiling} 章原文</p>}
        </div>
        <button type="button" aria-label="用量与费用" title="用量与费用"
          disabled={!chat.ready || chat.busy} onClick={() => setUsage(true)}
          className="cursor-pointer rounded-full p-2 text-ink-muted hover:bg-ink/[0.06] disabled:opacity-40">
          <Gauge size={17} />
        </button>
        <button type="button" aria-label="历史会话" title="历史会话"
          disabled={!chat.ready || chat.busy} onClick={() => setHistory(true)}
          className="cursor-pointer rounded-full p-2 text-ink-muted hover:bg-ink/[0.06] disabled:opacity-40">
          <History size={17} />
        </button>
        <button type="button" disabled={chat.loading} onClick={chat.reset} title="新对话" aria-label="新对话"
          className="cursor-pointer rounded-full p-2 text-ink-muted hover:bg-ink/[0.06]">
          <MessageSquarePlus size={16} />
        </button>
      </div>
      <div ref={log} role="log" aria-label="本书对话" aria-live="polite"
        onScroll={e => {
          const node = e.currentTarget;
          follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 60;
        }}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 text-sm leading-relaxed [overflow-wrap:anywhere]">
        {chat.loading && <p role="status" className="text-xs text-ink-muted">正在恢复本书会话…</p>}
        {chat.more && (
          <button type="button" className="w-full cursor-pointer text-center text-xs text-teal-archive"
            onClick={() => {
              previousHeight.current = log.current?.scrollHeight ?? 0;
              void chat.earlier();
            }}>加载更早的问答</button>
        )}
        {!chat.loading && !chat.turns.length && (
          <div className="space-y-2 py-2 text-[13px]">
            <p className="mb-3 text-ink-muted">想从哪里开始？点击问题可以修改。</p>
            {(chat.truthMode ? [
              "完整复盘全书，按时间还原诡计，逐步解释推理链、误导和伏笔。",
              "哪些证据能锁定责任人？哪些结论仍有疑点？",
              "从结局倒推，最早的伏笔在哪里？",
            ] : ["已出场的人物之间有什么关系？", "有哪些值得留意的线索？", "按时间顺序梳理目前发生的事。"]).map(q =>
              <button key={q} type="button" onClick={() => chat.setDraft(q)} disabled={chat.busy}
                className="block cursor-pointer rounded-xl bg-ink/[0.04] px-3 py-2 text-left hover:bg-ink/[0.08]">{q}</button>)}
          </div>
        )}
        {chat.turns.map(turn =>
          <div key={turn.id} className="space-y-3">
            {turn.truth_mode ?
              <p className="text-center text-[11px] text-crimson">
                全书真相{turn.parts[0]?.report_used === true ? " · 已结合整书分析" :
                  turn.parts[0]?.report_used === false ? " · 暂无匹配报告，仅依据原文" : ""}
                {turn.parts[0]?.complete_text === false ? " · 全书检索" : ""}
              </p> :
              <p className="text-center text-[11px] text-ink-subtle">提问时截至第 {turn.through_chapter} 章</p>}
            <p className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-sm bg-teal-archive px-3 py-2 text-white">{turn.question}</p>
            {turn.parts.filter(part => !part.report_title).map((part, j) =>
              <div key={j} className="space-y-1.5">
                {part.section && (
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <h3 className="text-sm font-semibold">{part.section}</h3>
                    <span className="rounded-md bg-ink/[0.05] px-1.5 py-0.5 text-[11px] text-ink-muted">{part.basis}</span>
                  </div>
                )}
                <Evidence part={part} truth={turn.truth_mode} chat={chat} />
              </div>)}
            {turn.truth_mode && turn.parts.some(part => part.report_title) && (
              <div className="space-y-1 border-t border-line/70 pt-3">
                <h3 className="pb-1 text-xs font-semibold text-ink-muted">整书分析依据 · 展开核对原文</h3>
                {turn.parts.filter(part => part.report_title).map((part, i) => (
                  <details key={i} className="rounded-lg bg-ink/[0.04] px-3 py-2 text-[13px]">
                    <summary className="cursor-pointer text-[13px] font-medium">
                      {part.section} · {part.report_title}
                    </summary>
                    <div className="mt-2 space-y-2">
                      <span className="text-xs font-medium text-crimson">{part.basis}</span>
                      <Evidence part={part} truth chat={chat} />
                    </div>
                  </details>
                ))}
              </div>
            )}
            {turn.usage && <UsageDetail usage={turn.usage} />}
          </div>)}
        {chat.busy && <p role="status" className="animate-pulse text-xs text-ink-muted">正在核对原文…</p>}
        {chat.error && <p role="alert" className="text-xs text-crimson">{chat.error}</p>}
      </div>
      <form className="flex items-end gap-2 border-t border-line/70 p-3"
        onSubmit={event => { event.preventDefault(); follow.current = true; void chat.send(); }}>
        <textarea rows={2} maxLength={800} aria-label="询问本书助手" placeholder={chat.truthMode ? "复盘全书，追问动机、诡计和证据…" : "询问人物关系、线索或矛盾…"}
          disabled={!chat.ready || chat.busy} value={chat.draft} onChange={e => chat.setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          className="min-w-0 flex-1 resize-none rounded-xl bg-ink/[0.05] px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-teal-archive" />
        {chat.busy ?
          <button key="stop" type="button" aria-label="停止生成" onClick={chat.stop}
            className="grid h-8 w-8 cursor-pointer place-items-center rounded-full bg-ink text-surface">
            <Square size={12} fill="currentColor" />
          </button> :
          <button key="send" type="submit" disabled={!chat.ready || !chat.draft.trim()} aria-label="发送问题"
            className="grid h-8 w-8 cursor-pointer place-items-center rounded-full bg-teal-archive text-white disabled:opacity-35">
            <ArrowUp size={17} />
          </button>}
      </form>
    </section>
  );
}


function Evidence({ part, truth, chat }: { part: AnswerPart; truth: boolean; chat: Assistant }) {
  return (
    <>
      <p className="whitespace-pre-line">{part.text}</p>
      {part.sources.length > 0 && (
        <div className={truth ? "flex flex-wrap gap-1.5" : "space-y-1.5"}>
          {part.sources.map((source, k) => {
            if (truth && part.sources.slice(0, k).some(
              prev => prev.chapter === source.chapter && prev.block === source.block,
            )) return null;
            return (
              <button type="button" key={k} title={source.text} onClick={() => chat.onCite(source)}
                className={truth ?
                  "cursor-pointer rounded-md bg-teal-archive/10 px-2 py-1 text-left hover:bg-teal-archive/20" :
                  "block w-full cursor-pointer rounded-lg border border-line/70 bg-ink/[0.025] px-2.5 py-1.5 text-left hover:bg-teal-archive/10"}>
                <span className="flex items-center gap-1 text-[11px] font-medium text-teal-archive">
                  <BookOpen size={12} />第 {source.chapter} 章 · 第 {source.block} 段
                </span>
                {!truth && <span className="line-clamp-2 text-xs text-ink-muted">{source.text}</span>}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
