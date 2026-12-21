"use client";

import { type CSSProperties, type RefObject } from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ListTree,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  SlidersHorizontal,
} from "lucide-react";
import type {
  ReaderBlock,
  ReaderBook,
  ReaderChapter,
  ReaderPreferences,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  normalizeReaderPreferences,
  type LoadState,
} from "./utils";

type ReaderPanelProps = {
  panelRef: RefObject<HTMLElement | null>;
  copyRef: RefObject<HTMLElement | null>;
  readerBook: ReaderBook | null;
  readerChapter: ReaderChapter | undefined;
  readerBlocks: ReaderBlock[];
  readerState: LoadState;
  readerError: string;
  readerChapterNumber: number;
  readerMaxChapter: number;
  readerPreferences: ReaderPreferences;
  readerTocOpen: boolean;
  readerSettingsOpen: boolean;
  readerFocused: boolean;
  onToggleToc: () => void;
  onToggleSettings: () => void;
  onToggleFocus: () => void;
  onCloseReader: () => void;
  onPreferencesChange: (next: ReaderPreferences) => void;
  onMoveReader: (nextChapter: number) => void;
  className?: string;
};

export function ReaderPanel({
  panelRef,
  copyRef,
  readerBook,
  readerChapter,
  readerBlocks,
  readerState,
  readerError,
  readerChapterNumber,
  readerMaxChapter,
  readerPreferences,
  readerTocOpen,
  readerSettingsOpen,
  readerFocused,
  onToggleToc,
  onToggleSettings,
  onToggleFocus,
  onCloseReader,
  onPreferencesChange,
  onMoveReader,
  className,
}: ReaderPanelProps) {
  const readerStyle = {
    "--reader-font-size": `${readerPreferences.font_size}px`,
    "--reader-line-height": readerPreferences.line_height,
    "--reader-content-width": `${readerPreferences.content_width}px`,
  } as CSSProperties;

  const isChinese =
    !readerBook?.language ||
    readerBook.language.toLowerCase().startsWith("zh") ||
    readerBlocks.some((b) => /[\u3400-\u9fff]/.test(b.text));

  const readPercent = readerBook
    ? Math.round((readerChapterNumber / readerMaxChapter) * 100)
    : 0;

  return (
    <aside
      ref={panelRef}
      data-theme={readerPreferences.theme}
      aria-label="小说阅读器"
      style={readerStyle}
      className={cn(
        "reader-surface flex h-full min-h-0 flex-col overflow-hidden",
        !readerFocused && "border-r border-[var(--reader-border)]",
        className,
      )}
    >
      {/* 顶部控制栏 */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--reader-border)] bg-[var(--reader-chrome)] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <BookOpen size={15} className="shrink-0 text-[var(--reader-accent)]" />
          <strong className="text-xs font-bold text-[var(--reader-ink)]">
            阅读器
          </strong>
          <span className="truncate text-[11px] text-[var(--reader-muted)]">
            {readerState === "ready"
              ? "真实正文"
              : readerState === "loading"
                ? "读取中"
                : "不可用"}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleToc}
            title="目录"
            aria-label="目录"
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer",
              readerTocOpen
                ? "bg-[var(--reader-accent)] text-white"
                : "text-[var(--reader-muted)] hover:bg-black/5 hover:text-[var(--reader-ink)]",
            )}
          >
            <ListTree size={15} />
          </button>
          <button
            type="button"
            onClick={onToggleSettings}
            title="阅读设置"
            aria-label="阅读设置"
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer",
              readerSettingsOpen
                ? "bg-[var(--reader-accent)] text-white"
                : "text-[var(--reader-muted)] hover:bg-black/5 hover:text-[var(--reader-ink)]",
            )}
          >
            <SlidersHorizontal size={15} />
          </button>
          <button
            type="button"
            onClick={onToggleFocus}
            title={readerFocused ? "退出专注阅读" : "进入专注阅读"}
            aria-label={readerFocused ? "退出专注阅读" : "进入专注阅读"}
            className={cn(
              "hidden md:flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer",
              readerFocused
                ? "bg-[var(--reader-accent)] text-white"
                : "text-[var(--reader-muted)] hover:bg-black/5 hover:text-[var(--reader-ink)]",
            )}
          >
            {readerFocused ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          {!readerFocused && (
            <button
              type="button"
              onClick={onCloseReader}
              title="收起阅读器"
              aria-label="收起阅读器"
              className="hidden md:flex h-7 w-7 items-center justify-center rounded-md text-[var(--reader-muted)] hover:bg-black/5 hover:text-[var(--reader-ink)] cursor-pointer"
            >
              <PanelLeftClose size={15} />
            </button>
          )}
        </div>
      </div>

      {/* 目录或正文区 */}
      {readerTocOpen ? (
        <nav
          aria-label="目录"
          className="reader-toc flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="flex items-center justify-between border-b border-[var(--reader-border)] px-4 py-2.5 text-xs">
            <strong className="font-semibold text-[var(--reader-ink)]">
              全书目录
            </strong>
            <span className="font-mono text-[11px] text-[var(--reader-muted)]">
              共 {readerBook?.chapters.length ?? 0} 章
            </span>
          </div>
          <div className="reader-toc-list flex-1 overflow-y-auto p-2 space-y-0.5">
            {readerBook?.chapters.map((item) => {
              const isCurrent = item.number === readerChapterNumber;
              const prefix =
                item.structural_path.slice(0, -1).join(" › ") ||
                `第 ${item.number} 章`;
              return (
                <button
                  key={item.number}
                  type="button"
                  aria-current={isCurrent ? "page" : undefined}
                  onClick={() => {
                    onMoveReader(item.number);
                    onToggleToc();
                  }}
                  className={cn(
                    "grid w-full grid-cols-[minmax(80px,36%)_minmax(0,1fr)] items-center gap-2 rounded-lg px-3 py-2 text-left text-xs transition-colors cursor-pointer",
                    isCurrent
                      ? "bg-[var(--reader-accent)]/15 font-semibold text-[var(--reader-accent)]"
                      : "text-[var(--reader-ink)] hover:bg-black/5",
                  )}
                >
                  <span
                    title={prefix}
                    className="truncate text-[11px] text-[var(--reader-muted)]"
                  >
                    {prefix}
                  </span>
                  <strong className="truncate font-medium">
                    {item.title || `第 ${item.number} 章`}
                  </strong>
                </button>
              );
            })}
          </div>
        </nav>
      ) : (
        <>
          {readerSettingsOpen && (
            <ReaderSettings
              preferences={readerPreferences}
              onChange={onPreferencesChange}
            />
          )}

          {/* 章节切换栏 */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--reader-border)] bg-[var(--reader-bg)] px-2.5 py-2">
            <button
              type="button"
              disabled={!readerBook || readerChapterNumber <= 1}
              onClick={() => onMoveReader(readerChapterNumber - 1)}
              aria-label="上一章"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--reader-border)] text-[var(--reader-ink)] hover:bg-black/5 disabled:opacity-35 cursor-pointer"
            >
              <ChevronLeft size={15} />
            </button>
            <div className="min-w-0 text-center leading-tight">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--reader-muted)]">
                {readerChapter ? `第 ${readerChapter.number} 章` : "—"}
              </div>
              <div className="truncate text-xs font-semibold text-[var(--reader-ink)]">
                {readerChapter?.title ??
                  (readerState === "loading" ? "正在读取…" : "无可读章节")}
              </div>
            </div>
            <button
              type="button"
              disabled={!readerBook || readerChapterNumber >= readerMaxChapter}
              onClick={() => onMoveReader(readerChapterNumber + 1)}
              aria-label="下一章"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--reader-border)] text-[var(--reader-ink)] hover:bg-black/5 disabled:opacity-35 cursor-pointer"
            >
              <ChevronRight size={15} />
            </button>
          </div>

          {/* 正文滚动区 */}
          <article
            ref={copyRef}
            className={cn(
              "reader-copy flex-1 px-5 py-6 sm:px-7 sm:py-8",
              isChinese ? "lang-zh" : "lang-en",
            )}
          >
            {readerChapter ? (
              <>
                {readerChapter.structural_path.length > 1 && (
                  <div className="mb-2 text-xs font-sans text-[var(--reader-muted)]">
                    {readerChapter.structural_path.slice(0, -1).join(" › ")}
                  </div>
                )}
                {readerChapter.title && <h1>{readerChapter.title}</h1>}
                {readerBlocks.map((block, index) => (
                  <ReaderBlockContent
                    key={`${block.type}-${index}-${block.text.slice(0, 20)}`}
                    block={block}
                    index={index}
                  />
                ))}

                {/* 章末翻页引导 */}
                <div className="mt-10 flex items-center justify-between border-t border-[var(--reader-border)] pt-5 font-sans text-xs">
                  <button
                    type="button"
                    disabled={readerChapterNumber <= 1}
                    onClick={() => onMoveReader(readerChapterNumber - 1)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--reader-border)] px-3 py-1.5 text-[var(--reader-ink)] hover:bg-black/5 disabled:opacity-35 cursor-pointer"
                  >
                    <ChevronLeft size={14} />
                    <span>上一章</span>
                  </button>
                  <button
                    type="button"
                    disabled={readerChapterNumber >= readerMaxChapter}
                    onClick={() => onMoveReader(readerChapterNumber + 1)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--reader-accent)] px-3.5 py-1.5 font-medium text-white hover:opacity-90 disabled:opacity-35 cursor-pointer"
                  >
                    <span>下一章</span>
                    <ChevronRight size={14} />
                  </button>
                </div>
              </>
            ) : (
              <div className="flex h-full flex-col items-center justify-center py-12 text-center font-sans">
                <strong className="text-sm font-semibold text-[var(--reader-ink)]">
                  {readerState === "loading" ? "正在读取正文…" : "正文暂不可用"}
                </strong>
                <div className="mt-1.5 max-w-xs text-xs leading-relaxed text-[var(--reader-muted)]">
                  {readerState === "loading"
                    ? "正在加载这本书的章节排版。"
                    : readerError || "这本书还没有可用的正文版本。"}
                </div>
              </div>
            )}
          </article>
        </>
      )}

      {/* 底部进度条 */}
      <div className="flex h-9 shrink-0 items-center justify-between border-t border-[var(--reader-border)] bg-[var(--reader-chrome)] px-3.5 text-[11px] font-mono tabular-nums text-[var(--reader-muted)]">
        <span>阅读进度 {readPercent}%</span>
        <span>
          第 {readerBook ? readerChapterNumber : 0} /{" "}
          {readerBook ? readerMaxChapter : 0} 章
        </span>
      </div>
    </aside>
  );
}

export function ReaderBlockContent({
  block,
  index,
}: {
  block: ReaderBlock;
  index: number;
}) {
  if (block.type === "divider") {
    return (
      <div className="reader-divider" role="separator" aria-label="原文分隔符">
        ❖
      </div>
    );
  }
  if (block.type === "heading") {
    return <h2 className="reader-subheading">{block.text}</h2>;
  }
  if (block.type === "quote") {
    return <blockquote>{block.text}</blockquote>;
  }
  if (block.type === "pre") {
    return <pre>{block.text}</pre>;
  }
  if (block.type === "figure") {
    return (
      <figure className="reader-figure">
        <div
          aria-hidden="true"
          className="mx-auto flex h-16 w-24 items-center justify-center rounded-md border border-[var(--reader-border)] bg-[var(--reader-quote-bg)] font-serif text-sm text-[var(--reader-muted)]"
        >
          原书插图
        </div>
        <figcaption>{block.alt || block.text || "原书插图"}</figcaption>
      </figure>
    );
  }
  if (block.type === "pagebreak") {
    return <span data-page-label={block.text} aria-hidden="true" />;
  }

  return (
    <p
      data-reader-block={index + 1}
      className={
        block.semantic_type?.includes("note")
          ? "text-[0.92em] text-[var(--reader-muted)]"
          : undefined
      }
    >
      {block.text}
    </p>
  );
}

export function ReaderSettings({
  preferences,
  onChange,
}: {
  preferences: ReaderPreferences;
  onChange: (preferences: ReaderPreferences) => void;
}) {
  const update = (change: Partial<ReaderPreferences>) =>
    onChange(normalizeReaderPreferences({ ...preferences, ...change }));

  return (
    <section
      aria-label="阅读设置"
      className="shrink-0 space-y-3 border-b border-[var(--reader-border)] bg-[var(--reader-chrome)] px-4 py-3 text-xs"
    >
      <div className="grid gap-2.5">
        <label className="grid grid-cols-[40px_1fr_44px] items-center gap-2">
          <span className="text-[var(--reader-muted)]">字号</span>
          <input
            type="range"
            min="14"
            max="22"
            value={preferences.font_size}
            onChange={(event) => update({ font_size: Number(event.target.value) })}
            className="accent-[var(--reader-accent)] cursor-pointer"
          />
          <output className="text-right font-mono tabular-nums text-[var(--reader-ink)]">
            {preferences.font_size}px
          </output>
        </label>

        <label className="grid grid-cols-[40px_1fr_44px] items-center gap-2">
          <span className="text-[var(--reader-muted)]">行距</span>
          <input
            type="range"
            min="1.5"
            max="2.4"
            step="0.1"
            value={preferences.line_height}
            onChange={(event) =>
              update({ line_height: Number(event.target.value) })
            }
            className="accent-[var(--reader-accent)] cursor-pointer"
          />
          <output className="text-right font-mono tabular-nums text-[var(--reader-ink)]">
            {preferences.line_height.toFixed(1)}
          </output>
        </label>

        <label className="grid grid-cols-[40px_1fr_44px] items-center gap-2">
          <span className="text-[var(--reader-muted)]">版心</span>
          <input
            type="range"
            min="520"
            max="900"
            step="20"
            value={preferences.content_width}
            onChange={(event) =>
              update({ content_width: Number(event.target.value) })
            }
            className="accent-[var(--reader-accent)] cursor-pointer"
          />
          <output className="text-right font-mono tabular-nums text-[var(--reader-ink)]">
            {preferences.content_width}px
          </output>
        </label>
      </div>

      <div className="grid grid-cols-3 gap-1.5 pt-1" aria-label="阅读主题">
        {(
          [
            ["light", "浅纸", "bg-[#faf8f4] border-[#d9d3c7]"],
            ["sepia", "羊皮纸", "bg-[#f5eee2] border-[#cbbda4]"],
            ["dark", "夜读", "bg-[#1c1b19] border-[#44403a]"],
          ] as const
        ).map(([theme, label, swatchClass]) => (
          <button
            key={theme}
            type="button"
            onClick={() => update({ theme })}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-lg border py-1.5 font-medium transition-all cursor-pointer",
              preferences.theme === theme
                ? "border-[var(--reader-accent)] bg-[var(--reader-accent)]/12 text-[var(--reader-ink)]"
                : "border-[var(--reader-border)] text-[var(--reader-muted)] hover:text-[var(--reader-ink)]",
            )}
          >
            <span className={cn("h-3 w-3 rounded-full border", swatchClass)} />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
