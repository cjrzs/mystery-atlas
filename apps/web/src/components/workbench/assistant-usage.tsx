"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, Gauge } from "lucide-react";
import { apiRequest } from "@/lib/api";
import type { TurnUsage } from "@/lib/book-assistant";
import type { Assistant } from "./use-book-assistant";

type Totals = {
  requests: number;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  elapsed_ms: number;
  estimated_cny: number;
  unpriced: number;
  estimated_requests: number;
  unfinished: number;
};

type Overview = {
  book: Totals;
  thread: Totals | null;
  account: Totals;
  index: "ready" | "building" | "fallback";
};

const fmt = (n: number) => n.toLocaleString("zh-CN");
const price = (n: number | null) => n == null ? "费用未知" : `¥${n.toFixed(6)}`;
const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} 秒`;

export function UsageDetail({ usage: u }: { usage: TurnUsage }) {
  const r = u.retrieval;
  return (
    <details className="rounded-lg border border-line/70 px-2.5 py-2 text-xs tabular-nums text-ink-muted">
      <summary className="cursor-pointer leading-relaxed">
        {u.estimated ? "约 " : ""}{fmt(u.prompt_tokens + u.completion_tokens)} Token · {price(u.estimated_cny)} · {seconds(u.elapsed_ms)}
      </summary>
      <div className="mt-2 space-y-1.5 border-t border-line/60 pt-2 leading-relaxed">
        <p className="font-medium text-ink">{r.intent} · {r.mode === "hybrid" ? "混合检索" : "章节检索"}{r.cache_hit && " · 检索缓存命中"}</p>
        <p>输入 {fmt(u.prompt_tokens)}，其中缓存命中 {fmt(u.cached_tokens)}。输出 {fmt(u.completion_tokens)}。</p>
        <p>主回答输入预算 {fmt(r.input_limit)}，本轮总预算 {fmt(r.total_limit)}。</p>
        {r.reranked != null && <p>关键词召回 {r.bm25}，向量召回 {r.dense}，图谱召回 {r.graph}，精排 {r.reranked}。</p>}
        <p>采用 {r.selected ?? 0} 段原文{r.supplement ? "，已补充检索" : ""}。</p>
        <p className="font-medium text-ink">模型调用 · {u.calls.length} 次</p>
        {u.calls.map((c,i) => <div key={i} className="border-t border-line/50 py-1">
          <div className="flex items-center justify-between gap-1">
            <span>{c.stage} · {c.measured ? "" : "约 "}{fmt(c.prompt_tokens + c.completion_tokens)}</span>
            <span>{price(c.cost_units == null ? null : c.cost_units / 1e8)}</span>
          </div>
          <span className="text-[11px] text-ink-subtle">{c.model} · {c.tariff} · {seconds(c.elapsed_ms)}</span>
        </div>)}
        <p>费用按模型费率估算，最终以服务商账单为准。</p>
      </div>
    </details>
  );
}

function TotalsCard({ title, data }: { title: string; data: Totals }) {
  const total = data.prompt_tokens + data.completion_tokens;
  return (
    <div className="space-y-2.5 rounded-xl border border-line/80 p-3.5 text-xs text-ink-muted">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-ink">{title}</h3>
        <span>{data.requests} 次提问</span>
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <span><b className="text-lg font-semibold text-ink">{fmt(total)}</b> Token</span>
        <span className="text-sm font-medium text-ink">{price(data.unpriced && data.unpriced === data.requests ? null : data.estimated_cny)}</span>
      </div>
      {total>0 && <div className="flex h-1.5 overflow-hidden rounded-full bg-ink/10">
        <div className="bg-teal-archive" style={{width:`${100*data.prompt_tokens/total}%`}} />
        <div className="flex-1 bg-[#9774d9]" />
      </div>}
      <div className="flex flex-wrap justify-between gap-1">
        <span>输入 {fmt(data.prompt_tokens)}</span><span>输出 {fmt(data.completion_tokens)}</span>
      </div>
      <p>输入缓存命中 {fmt(data.cached_tokens)} · 平均 {seconds(data.elapsed_ms/Math.max(1,data.requests))}</p>
      {data.estimated_requests>0 && <p>含 {data.estimated_requests} 次本地估算用量。</p>}
      {data.unfinished>0 && <p>含 {data.unfinished} 次未完成提问。</p>}
      {data.unpriced>0 && <p>{data.unpriced} 次费用未知，合计只含可计价记录。</p>}
    </div>
  );
}

export function AssistantUsage({chat,close}:{chat:Assistant;close:()=>void}) {
  const [data,setData]=useState<Overview|null>(null);
  const [error,setError]=useState(false);
  const {authorize,id}=chat;
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    authorize(signal).then(scope=>apiRequest<Overview>("/assistant/usage",{
      method:"POST",signal,body:JSON.stringify({...scope,id}),
    })).then(result=>{if(!signal.aborted)setData(result);}).catch(()=>{if(!signal.aborted)setError(true);});
    return ()=>controller.abort();
  },[id,authorize]);
  return (
    <section aria-label="用量与费用" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-line/70 px-3 py-3">
        <button type="button" aria-label="返回对话" className="cursor-pointer rounded-full p-1 hover:bg-ink/5" onClick={close}><ChevronLeft size={18}/></button>
        <h2 className="flex-1 text-sm font-semibold">用量与费用</h2>
        <Gauge size={17} className="text-ink-muted" />
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs leading-relaxed tabular-nums">
        {error ? <p role="alert">加载失败，请重新打开用量面板。</p> : !data ? <p role="status">正在统计…</p> : <>
          <p className="text-ink-muted">{chat.truthMode?"本书含真相复盘":`本书仅统计截至第 ${chat.ceiling} 章的普通问答`} · {data.index==="ready"?"混合索引就绪":data.index==="building"?"索引构建中，暂用章节检索":"章节检索"}</p>
          {data.thread && <TotalsCard title="当前会话" data={data.thread}/>}
          <TotalsCard title="本书当前版本" data={data.book}/>
          <TotalsCard title={chat.guest?"本浏览器访客":"我的账号"} data={data.account}/>
          <p className="px-1 text-ink-muted">只统计当前可见范围的助手请求，含检索扩展、回答、核验及补查。删除会话后保留无正文的用量记录。费用为人民币估算，未计入整书分析与本地计算成本。</p>
        </>}
      </div>
    </section>
  );
}
