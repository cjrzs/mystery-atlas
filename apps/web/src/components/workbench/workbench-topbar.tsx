"use client";

import Link from "next/link";
import type { CSSProperties } from "react";
import {
  ChevronLeft,
  Eye,
  EyeOff,
  MessageSquareText,
  Search,
  ShieldAlert,
} from "lucide-react";
import { AccountButton } from "@/components/auth-provider";
import type { ReaderBook } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { LoadState } from "./utils";

type WorkbenchTopbarProps = {
  backHref: string;
  workTitle: string;
  readerBook: ReaderBook | null;
  readerState: LoadState;
  chapter: number;
  readerMaxChapter: number;
  truthMode: boolean;
  onChapterChange: (nextChapter: number) => void;
  onToggleTruthMode: () => void;
  onOpenSearch: () => void;
};

export function WorkbenchTopbar({
  backHref,
  workTitle,
  readerBook,
  readerState,
  chapter,
  readerMaxChapter,
  truthMode,
  onChapterChange,
  onToggleTruthMode,
  onOpenSearch,
}: WorkbenchTopbarProps) {
  const progress =
    readerMaxChapter > 1 ? ((chapter - 1) / (readerMaxChapter - 1)) * 100 : 100;

  return (
    <header className="sticky top-0 z-30 flex h-13 shrink-0 items-center gap-2 sm:gap-2.5 px-3 sm:px-4 material-bar hairline-b">
      <Link
        href={backHref}
        aria-label="返回档案库"
        title="返回档案库"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition-[background-color,color,transform] duration-200 hover:bg-ink/[0.06] hover:text-ink active:scale-90"
      >
        <ChevronLeft size={20} strokeWidth={2.2} />
      </Link>

      <div className="flex min-w-0 items-center gap-2.5">
        <div
          aria-hidden="true"
          className="relative hidden sm:flex h-8 w-6 shrink-0 items-center justify-center overflow-hidden rounded-[3px] bg-gradient-to-br from-[#4f8cff] to-[#2a55d9] font-display text-[11px] font-semibold text-white shadow-[0_1px_2px_rgb(0_0_0/0.15),0_3px_8px_rgb(0_0_0/0.12)]"
        >
          <span className="absolute inset-y-0 left-0 w-[3px] bg-gradient-to-r from-black/25 to-transparent" />
          <span className="relative">{workTitle.slice(0, 1)}</span>
        </div>
        <div className="min-w-0 leading-tight">
          <div className="truncate font-display text-[14px] sm:text-[15px] font-semibold text-ink max-w-36 sm:max-w-56 lg:max-w-72">
            {workTitle}
          </div>
          <div className="hidden md:block truncate text-[11px] text-ink-subtle">
            {readerBook
              ? `${readerBook.visibility === "public" ? "公共" : "私人"}档案 · ${readerBook.edition_title}`
              : readerState === "error"
                ? "正文读取失败"
                : "正在连接档案…"}
          </div>
        </div>
      </div>

      <div className="flex-1" />

      {/* 防剧透信息截止进度条 */}
      <label
        className={cn(
          "hidden md:flex h-8 items-center gap-3 rounded-full pl-3 pr-3.5 text-[12px] transition-colors duration-300",
          truthMode
            ? "bg-crimson/10 text-crimson"
            : "bg-ink/[0.05] text-ink",
        )}
      >
        <span className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap">
          {truthMode ? (
            <ShieldAlert size={14} className="text-crimson" />
          ) : (
            <Eye size={14} className="text-teal-archive" />
          )}
          <span>{truthMode ? "真相模式" : "信息截止"}</span>
        </span>
        <input
          type="range"
          min="1"
          max={readerMaxChapter}
          value={chapter}
          disabled={!readerBook}
          onChange={(event) => onChapterChange(Number(event.target.value))}
          style={{ "--range-progress": `${progress}%` } as CSSProperties}
          className={cn("apple-range w-24 lg:w-36", truthMode && "apple-range-danger")}
        />
        <strong className="min-w-12 text-right text-[12px] font-semibold tabular-nums">
          第 {chapter} 章
        </strong>
      </label>

      <button
        type="button"
        disabled={!readerBook}
        onClick={onToggleTruthMode}
        aria-pressed={truthMode}
        className={cn(
          "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-[background-color,color,transform] duration-200 active:scale-[0.96] cursor-pointer disabled:opacity-40",
          truthMode
            ? "bg-crimson text-white shadow-[0_1px_2px_rgb(0_0_0/0.12)] hover:bg-crimson/90"
            : "text-ink-muted hover:bg-crimson/10 hover:text-crimson",
        )}
      >
        {truthMode ? <EyeOff size={14} /> : <Eye size={14} />}
        <span className="hidden sm:inline">{truthMode ? "退出真相" : "真相模式"}</span>
      </button>

      <div className="hidden sm:block h-5 w-px bg-line-strong/70" aria-hidden="true" />

      <button
        type="button"
        onClick={onOpenSearch}
        aria-label="搜索本书"
        title="搜索本书人物与章节"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition-[background-color,color,transform] duration-200 hover:bg-ink/[0.06] hover:text-ink active:scale-90 cursor-pointer"
      >
        <Search size={16} strokeWidth={2.1} />
      </button>

      <Link
        href={`/feedback${
          readerBook
            ? `?work_id=${readerBook.work_id}&edition_id=${readerBook.edition_id}&chapter=${chapter}`
            : ""
        }`}
        aria-label="反馈当前内容"
        title="反馈当前内容"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition-[background-color,color,transform] duration-200 hover:bg-ink/[0.06] hover:text-ink active:scale-90"
      >
        <MessageSquareText size={16} strokeWidth={2.1} />
      </Link>

      <AccountButton compact />
    </header>
  );
}
