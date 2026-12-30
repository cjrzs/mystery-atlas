"use client";

import Link from "next/link";
import { useAuth } from "../auth-provider";
import {useBalance,fmt,total} from "../point-balance";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, BookOpen, ChevronDown, History, MessageSquarePlus, ShieldAlert, ShieldCheck, Square } from "lucide-react";
import { AssistantHistory } from "./assistant-history";
import type { AnswerPart, Citation } from "@/lib/book-assistant";
import type { Assistant } from "./use-book-assistant";

export function BookAssistant({ chat, title }: { chat: Assistant; title: string }) {
  const {user}=useAuth();
  const {balance}=useBalance(user?.id);
  const [history, setHistory] = useState(false);
  const previousHeight = useRef(0);
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const latestTurn = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = log.current;
    if (!node) return;
    if (previousHeight.current) {
      node.scrollTop = node.scrollHeight - previousHeight.current;
      previousHeight.current = 0;
    } else if (follow.current) {
      const last = chat.turns.at(-1);
      const turn = latestTurn.current;
      if (last?.truth_mode && last.parts.length && turn && !chat.error) {
        // A verified replay arrives as a whole. Leave its opening in view.
        node.scrollTop += turn.getBoundingClientRect().top - node.getBoundingClientRect().top - 12;
      } else {
        node.scrollTop = node.scrollHeight;
      }
    }
  }, [chat.turns, chat.error, history]);

  if (history) return <AssistantHistory chat={chat} close={() => { follow.current = true; setHistory(false); }} />;

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-line/70 px-3 py-3">
        {chat.truthMode ? <ShieldAlert className="shrink-0 text-crimson" size={21} /> :
          <ShieldCheck className="shrink-0 text-teal-archive" size={21} />}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold">{title}助手</h2>
          {chat.truthMode ? <p className="text-[11px] font-medium text-crimson">真相模式 · 全书推理复盘</p> :
            <p className="text-[11px] text-ink-muted">仅依据第 1 至 {chat.ceiling} 章</p>}
        </div>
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
            ] : ["这本书截至目前讲了什么故事？", "已出场的人物之间有什么关系？", "你觉得哪个细节最值得留意？为什么？"]).map(q =>
              <button key={q} type="button" onClick={() => chat.setDraft(q)} disabled={chat.busy}
                className="block cursor-pointer rounded-xl bg-ink/[0.04] px-3 py-2 text-left hover:bg-ink/[0.08]">{q}</button>)}
          </div>
        )}
        {chat.turns.map((turn, index) =>
          <div key={turn.id} ref={index === chat.turns.length - 1 ? latestTurn : undefined} className="space-y-3">
            {turn.truth_mode ?
              <p className="text-center text-[11px] text-crimson">
                全书真相{turn.parts[0]?.report_used === true ? " · 已结合整书分析" :
                  turn.parts[0]?.report_used === false ? " · 暂无匹配报告，仅依据原文" : ""}
                {turn.parts[0]?.complete_text === false ? " · 全书检索" : ""}
              </p> :
              <p className="text-center text-[11px] text-ink-subtle">提问时截至第 {turn.through_chapter} 章</p>}
            <p className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-sm bg-teal-archive px-3 py-2 text-white">{turn.question}</p>
            {turn.parts.filter(part => !part.report_title).map((part, j) =>
              <p key={j} className={turn.truth_mode ? "whitespace-pre-line leading-7" : "whitespace-pre-line"}>{part.text}</p>)}
            <AnswerSources parts={turn.parts.filter(part => !part.report_title)} onCite={chat.onCite} />
            {turn.truth_mode && turn.parts.some(part => part.report_title) && (
              <details className="border-t border-line/70 pt-2">
                <summary className="cursor-pointer text-xs font-medium text-ink-muted">整书分析依据</summary>
                {turn.parts.filter(part => part.report_title).map((part, i) => (
                  <details key={i} className="mt-2 rounded-lg bg-ink/[0.04] px-3 py-2 text-[13px]">
                    <summary className="cursor-pointer font-medium">{part.section} · {part.report_title}</summary>
                    <div className="mt-2 space-y-2">
                      <span className="text-xs font-medium text-crimson">{part.basis}</span>
                      <p className="whitespace-pre-line">{part.text}</p>
                      <AnswerSources parts={[part]} onCite={chat.onCite} />
                    </div>
                  </details>
                ))}
              </details>
            )}
          </div>)}
        {chat.busy && <p role="status" className="animate-pulse text-xs text-ink-muted">{chat.truthMode ? "正在梳理经过，核对推理和原文…" : "正在思考…"}</p>}
        {chat.error && <p role="alert" className="text-xs text-crimson">{chat.error}</p>}
      </div>
      <Link className="block px-3 py-2 text-xs text-teal-archive" href={user?"/points":"/login"}>
        {!user?"登录后使用免费点数或个人密钥提问":!balance?"查看点数与模型":!balance.verified?"验证邮箱领取免费点数":balance.personal?"使用个人密钥 · 平台扣 0 点":"可用 "+fmt(total(balance))+" 点 · 本轮最多 "+(chat.truthMode?50:5)+" 点"} ›
      </Link>
      <form className="flex items-end gap-2 border-t border-line/70 p-3"
        onSubmit={event => { event.preventDefault(); follow.current = true; void chat.send(balance?.personal?"personal":"platform"); }}>
        <textarea rows={2} maxLength={800} aria-label="询问本书助手" placeholder={chat.truthMode ? "复盘全书，追问动机、诡计和证据…" : "聊聊你对人物、情节或线索的看法…"}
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

function AnswerSources({ parts, onCite }: { parts: AnswerPart[]; onCite: Assistant["onCite"] }) {
  // The reader opens the whole paragraph, even when several excerpts support the answer.
  const locations = new Map<string, Citation>();
  const labels = new Map<string, Set<string>>();
  for (const part of parts) {
    for (const source of part.sources) {
      const key = `${source.chapter}:${source.block}`;
      if (!locations.has(key)) locations.set(key, source);
      if (part.basis && !part.report_title) {
        const group = labels.get(key) ?? new Set<string>();
        group.add(part.basis);
        labels.set(key, group);
      }
    }
  }
  if (!locations.size) return null;

  return (
    <details className="group/sources">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded py-1 text-xs text-teal-archive hover:underline [&::-webkit-details-marker]:hidden">
        <BookOpen aria-hidden size={13} />
        查看原文 · {locations.size} 处
        <ChevronDown aria-hidden size={13} className="group-open/sources:rotate-180" />
      </summary>
      <div className="mt-1 space-y-1 border-l border-line pl-2">
        {Array.from(locations, ([key, source]) => (
          <button type="button" key={key} onClick={() => onCite(source)}
            className="block w-full cursor-pointer rounded-md px-2 py-1.5 text-left hover:bg-teal-archive/10">
            <span className="block text-[11px] font-medium text-teal-archive">第 {source.chapter} 章 · 第 {source.block} 段
              {labels.has(key) && <span className="ml-2 text-ink-muted">{Array.from(labels.get(key) ?? []).join(" / ")}</span>}
            </span>
            <span className="line-clamp-2 text-xs text-ink-muted">{source.text}</span>
          </button>
        ))}
      </div>
    </details>
  );
}
