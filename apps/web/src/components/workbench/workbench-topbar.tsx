"use client";

import Link from "next/link";
import {
  ArrowLeft,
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
  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 sm:gap-3 border-b border-line bg-surface/95 px-3 sm:px-4 backdrop-blur-md">
      <Link
        href={backHref}
        aria-label="返回档案库"
        title="返回档案库"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-paper/70 text-ink-muted transition-colors hover:border-line-strong hover:bg-surface hover:text-ink"
      >
        <ArrowLeft size={16} />
      </Link>

      <div className="flex min-w-0 items-center gap-2.5">
        <div
          aria-hidden="true"
          className="hidden sm:flex h-8 w-7 shrink-0 items-center justify-center rounded border border-teal-archive/25 bg-teal-soft font-serif text-sm font-bold text-teal-archive"
        >
          {workTitle.slice(0, 1)}
        </div>
        <div className="min-w-0 leading-tight">
          <div className="truncate font-serif text-sm sm:text-[15px] font-bold text-ink max-w-36 sm:max-w-56 lg:max-w-72">
            {workTitle}
          </div>
          <div className="hidden md:block truncate text-[11px] text-ink-muted">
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
          "hidden md:flex items-center gap-2.5 rounded-xl border px-3 py-1.5 text-xs transition-colors",
          truthMode
            ? "border-crimson/35 bg-crimson-soft/75 text-crimson"
            : "border-line bg-paper/80 text-ink",
        )}
      >
        <span className="inline-flex items-center gap-1 font-medium whitespace-nowrap">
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
          className="w-24 lg:w-32 accent-teal-archive cursor-pointer"
        />
        <strong className="min-w-14 text-right font-mono text-xs tabular-nums">
          第 {chapter} 章
        </strong>
      </label>

      <button
        type="button"
        disabled={!readerBook}
        aria-label={truthMode ? "退出真相" : "真相模式"}
        title={truthMode ? "退出真相" : "真相模式"}
        onClick={onToggleTruthMode}
        className={cn(
          "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50",
          truthMode
            ? "border-crimson bg-crimson text-white hover:bg-crimson/90"
            : "border-line bg-surface text-ink hover:border-crimson/40 hover:bg-crimson-soft/60 hover:text-crimson",
        )}
      >
        {truthMode ? <EyeOff size={14} /> : <Eye size={14} />}
        <span className="hidden sm:inline">
          {truthMode ? "退出真相" : "真相模式"}
        </span>
      </button>

      <button
        type="button"
        onClick={onOpenSearch}
        aria-label="搜索本书"
        title="搜索本书人物与章节 (Ctrl+K)"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink-muted hover:border-line-strong hover:bg-paper-muted hover:text-ink cursor-pointer"
      >
        <Search size={15} />
      </button>

      <Link
        href={`/feedback${
          readerBook
            ? `?work_id=${readerBook.work_id}&edition_id=${readerBook.edition_id}&chapter=${chapter}`
            : ""
        }`}
        aria-label="反馈当前内容"
        title="反馈当前内容"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink-muted hover:border-line-strong hover:bg-paper-muted hover:text-ink"
      >
        <MessageSquareText size={15} />
      </Link>

      <AccountButton compact />
    </header>
  );
}
