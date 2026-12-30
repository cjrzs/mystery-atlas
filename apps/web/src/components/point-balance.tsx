"use client";

import Link from "next/link";
import { useState, useRef, useCallback, useEffect } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Train,
  Waves,
  Search,
} from "lucide-react";
import { apiRequest } from "@/lib/api";
import { Button } from "./ui/button";
import { cn } from "@/lib/cn";

export type Order = {
  id: string;
  state: string;
  points: number;
  cents: number;
  suffix: string | null;
  created: string;
};
export type Balance = {
  verified: boolean;
  free: number;
  paid: number;
  held: number;
  monthly: number;
  month: string;
  personal: boolean;
  suffix: string | null;
  model: string;
  instructions: string;
  packs: { cents: number; points: number }[];
  orders: Order[];
  entries: {
    id: string;
    kind: string;
    label: string;
    created: string;
    delta: number;
    ceiling: number;
    state: string;
    personal: boolean;
  }[];
};
export const fmt = (n: number) => n.toLocaleString("zh-CN");
export const total = (b: Balance) => b.free + b.paid;
export const canPay = (b: Balance | null, points?: number | null) =>
  !!b?.verified && points != null && (b.personal || total(b) >= points);
export const changed = () => window.dispatchEvent(new Event("points-change"));
export function useBalance(userId?: string | null) {
  const [data, setData] = useState<{ owner: string; wallet: Balance } | null>(
    null,
  );
  const [error, setError] = useState("");
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const id = ++generation.current;
    if (!userId) return;
    try {
      const wallet = await apiRequest<Balance>("/points", {
        cache: "no-store",
      });
      if (generation.current === id) {
        setData({ owner: userId, wallet });
        setError("");
      }
    } catch (e) {
      if (generation.current === id) {
        setData(null);
        setError(e instanceof Error ? e.message : "余额读取失败");
      }
    }
  }, [userId]);
  const balance = data?.owner === userId ? (data?.wallet ?? null) : null;
  useEffect(() => {
    const start = window.setTimeout(reload, 0);
    const refresh = () => {
      if (!document.hidden) void reload();
    };
    const interval = window.setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    window.addEventListener("points-change", refresh);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(start);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("points-change", refresh);
    };
  }, [reload]);
  return { balance, error, reload };
}

const examples = [
  {
    title: "东方快车谋杀案",
    meta: "约 10.9 万字符 · 32 节",
    points: 1482,
    icon: Train,
    color: "#234c80",
  },
  {
    title: "无人生还",
    meta: "约 10.4 万字符 · 91 节",
    points: 3119,
    icon: Waves,
    color: "#30645c",
  },
  {
    title: "血字的研究",
    meta: "约 8.1 万字 · 14 节",
    points: 904,
    icon: Search,
    color: "#8b3646",
  },
];

export function BookQuote({
  balance: b,
  points,
  preview = false,
  estimated,
}: {
  balance: Balance;
  points?: number | null;
  preview?: boolean;
  estimated?: { prompt_tokens: number; completion_tokens: number };
}) {
  const [index, setIndex] = useState(0);
  const book = examples[index],
    needed = preview ? book.points : points;
  if (!b.verified)
    return (
      <Link href="/points" className="text-teal-archive">
        请先验证邮箱并领取本月免费点数 ›
      </Link>
    );
  if (needed == null) return <p>正在核对书籍点数，请刷新进度。</p>;
  const gap = needed - total(b),
    own = b.personal;
  const cost = estimated
    ? (b.model === "deepseek-v4-pro"
        ? estimated.prompt_tokens * 4.5 + estimated.completion_tokens * 13.5
        : estimated.prompt_tokens + 4 * estimated.completion_tokens) / 1e6
    : 0;
  return (
    <div className="space-y-3 text-sm tabular-nums">
      {preview && (
        <>
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">这本书的点数够吗？</h2>
            <span className="rounded-full bg-teal-soft px-3 py-1 text-xs text-teal-deep">
              样书试算
            </span>
          </div>
          <div className="flex gap-2 sm:gap-3 items-center flex-wrap py-1">
            <div
              className="grid place-items-center text-amber-100 rounded-r-xl rounded-l-sm h-[64px] w-[46px] sm:h-[80px] sm:w-[60px] ring-1 ring-inset ring-white/40 shadow-md"
              style={{
                background:
                  "linear-gradient(145deg," + book.color + ",#172639)",
              }}
            >
              <book.icon strokeWidth={1.3} size={28} />
            </div>
            <div className="flex-1 min-w-28" aria-live="polite">
              <h3 className="text-base font-semibold">{book.title}</h3>
              <p className="text-xs text-ink-muted mt-1">{book.meta}</p>
            </div>
            <div className="flex items-center gap-1 sm:gap-2 text-xs text-ink-muted ml-auto">
              <Button
                size="icon"
                aria-label="上一本"
                onClick={() =>
                  setIndex((index + examples.length - 1) % examples.length)
                }
              >
                <ChevronLeft size={16} />
              </Button>
              {index + 1} / {examples.length}
              <Button
                size="icon"
                aria-label="下一本"
                onClick={() => setIndex((index + 1) % examples.length)}
              >
                <ChevronRight size={16} />
              </Button>
            </div>
          </div>
        </>
      )}
      <div className="grid grid-cols-2 gap-3">
        {[
          ["本次最多扣除", fmt(own ? 0 : needed)],
          ["当前可用", fmt(total(b))],
        ].map(([label, val]) => (
          <div key={label} className="bg-ink/[.04] p-3 rounded-xl">
            <div className="text-xs text-ink-muted">{label}</div>
            <b className="text-xl">{val} 点</b>
          </div>
        ))}
      </div>
      <div
        role="status"
        className={cn(
          "rounded-xl p-3",
          own
            ? "bg-teal-soft text-teal-deep"
            : gap > 0
              ? "bg-amber-soft text-[#9a5400]"
              : "bg-green-soft text-[#126739]",
        )}
      >
        <strong>
          {own
            ? "使用个人密钥，平台扣 0 点"
            : gap > 0
              ? "还差 " + fmt(gap) + " 点"
              : "点数够用，可以分析全书"}
        </strong>
        <p className="text-xs mt-1">
          {own
            ? (cost
                ? "服务商预计收取 ¥" +
                  cost.toFixed(2) +
                  "–¥" +
                  (cost * 2).toFixed(2) +
                  "，"
                : "模型费用由服务商收取，") + "请确认个人账户余额。"
            : gap > 0
              ? "兑换点数或使用个人 API Key 后即可分析。"
              : "冻结后可用 " +
                fmt(-gap) +
                " 点，按用量结算，多余点数退回。失败全额解冻。"}
        </p>
      </div>
      {preview && (
        <Link
          href="/library/import"
          className="flex justify-center items-center gap-2 rounded-full bg-teal-archive text-white py-2 font-medium"
        >
          <BookOpen size={16} />
          上传自己的书
        </Link>
      )}
      {!preview && (
        <Link href="/points" className="inline-block text-teal-archive">
          {!own && gap > 0 ? "购买或兑换点数 · 配置个人密钥" : "查看点数与模型"}{" "}
          ›
        </Link>
      )}
      <details className="border-t border-line/70 pt-3 group">
        <summary className="flex cursor-pointer justify-between text-teal-archive font-medium list-none">
          点数的消耗例子
          <ChevronDown
            size={18}
            className="group-open:rotate-180 transition-transform"
          />
        </summary>
        <p className="text-xs text-ink-muted mt-2">
          平台模型分析整本书的预估消耗。
          {preview ? "点选书名即可试算。" : "实际报价以当前上传版本为准。"}
        </p>
        {examples.map((e, i) => (
          <button
            disabled={!preview}
            key={e.title}
            type="button"
            aria-pressed={preview && index === i}
            onClick={() => setIndex(i)}
            className={cn(
              "w-full mt-2 rounded-xl p-3 text-left flex items-center gap-2 border",
              preview && "cursor-pointer hover:bg-teal-soft",
              preview && index === i
                ? "border-teal-archive/40 bg-teal-soft"
                : "bg-ink/[.03] border-transparent",
            )}
          >
            <span
              style={{ backgroundColor: e.color }}
              className="text-amber-100 w-8 h-10 shrink-0 rounded-r-md rounded-l-sm grid place-items-center"
            >
              <e.icon size={18} />
            </span>
            <span className="flex-1">
              {e.title}
              <small className="block text-ink-muted">{e.meta}</small>
            </span>
            <b className="whitespace-nowrap text-xs">约 {fmt(e.points)} 点</b>
          </button>
        ))}
        <p className="text-xs text-ink-muted mt-2">
          阅读已有档案免费。个人密钥模式不消耗平台点数。
        </p>
      </details>
    </div>
  );
}
