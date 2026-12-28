"use client";

import {
  type CSSProperties,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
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
  MAX_READER_FONT_SIZE,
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
  onReturnFromCitation?: () => void;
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
  onMoveReader: moveReader,
  onReturnFromCitation,
  className,
}: ReaderPanelProps) {
  const [toolsOpen, setToolsOpen] = useState(false);
  const readingOnly = readerFocused && !toolsOpen;
  const anchor = useRef<{ block: Element; fraction: number } | null>(null);

  // A change of width or type size reflows all paragraphs above the viewport.
  const rememberPosition = useCallback(() => {
    const copy = copyRef.current;
    if (!copy?.scrollTop) return;
    const top = copy.getBoundingClientRect().top;
    for (const block of copy.children) {
      const rect = block.getBoundingClientRect();
      if (!rect.height || rect.bottom <= top) continue;
      anchor.current = { block, fraction: (top - rect.top) / rect.height };
      break;
    }
  }, [copyRef]);

  useLayoutEffect(() => {
    const copy = copyRef.current;
    const saved = anchor.current;
    anchor.current = null;
    if (!copy || !saved || !copy.contains(saved.block)) return;
    const rect = saved.block.getBoundingClientRect();
    copy.scrollTop += rect.top - copy.getBoundingClientRect().top + rect.height * saved.fraction;
  }, [copyRef, readerFocused, readerPreferences]);

  const toggleFocus = useCallback(() => {
    rememberPosition();
    setToolsOpen(false);
    onToggleFocus();
  }, [onToggleFocus, rememberPosition]);

  useEffect(() => {
    if (!readerFocused) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector('[aria-modal="true"]')) toggleFocus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [readerFocused, toggleFocus]);

  useLayoutEffect(() => {
    if (readingOnly) copyRef.current?.focus({ preventScroll: true });
  }, [copyRef, readingOnly]);

  function toggleTools() {
    if (!readerFocused || window.getSelection()?.isCollapsed === false) return;
    if (readerSettingsOpen) onToggleSettings();
    setToolsOpen((open) => !open);
  }

  function onMoveReader(number: number) {
    setToolsOpen(false);
    if (readerSettingsOpen && readerFocused) onToggleSettings();
    moveReader(number);
  }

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
      data-immersive={readingOnly}
      aria-label="小说阅读器"
      style={readerStyle}
      className={cn(
        "reader-surface relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden",
        !readerFocused && "border-r border-[var(--reader-border)]",
        className,
      )}
    >
      {/* 顶部控制栏 */}
      <div className="reader-toolbar flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--reader-border)] bg-[var(--reader-chrome)] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <BookOpen size={15} className="shrink-0 text-[var(--reader-accent)]" />
          <strong className="shrink-0 text-[13px] font-semibold text-[var(--reader-ink)]">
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

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onToggleToc}
            title="目录"
            aria-label="目录"
            aria-expanded={readerTocOpen}
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-full transition-colors cursor-pointer",
              readerTocOpen
                ? "bg-[var(--reader-accent)] text-white"
                : "text-[var(--reader-muted)] hover:bg-[var(--reader-hover)] hover:text-[var(--reader-ink)]",
            )}
          >
            <ListTree size={15} />
          </button>
          <button
            type="button"
            onClick={onToggleSettings}
            title="阅读设置"
            aria-label="阅读设置"
            aria-expanded={readerSettingsOpen}
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-full transition-colors cursor-pointer",
              readerSettingsOpen
                ? "bg-[var(--reader-accent)] text-white"
                : "text-[var(--reader-muted)] hover:bg-[var(--reader-hover)] hover:text-[var(--reader-ink)]",
            )}
          >
            <SlidersHorizontal size={15} />
          </button>
          <button
            type="button"
            onClick={toggleFocus}
            title={readerFocused ? "退出沉浸阅读 (Esc)" : "进入沉浸阅读"}
            className={cn(
              "reader-mode-toggle flex h-8 shrink-0 items-center justify-center gap-1 rounded-full px-2.5 text-xs font-medium transition-colors cursor-pointer",
              readerFocused
                ? "bg-[var(--reader-accent)] text-white"
                : "bg-[var(--reader-hover)] text-[var(--reader-ink)]",
            )}
          >
            {readerFocused ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            {readerFocused ? "退出沉浸" : "沉浸阅读"}
          </button>
          {!readerFocused && (
            <button
              type="button"
              onClick={onCloseReader}
              title="收起阅读器"
              aria-label="收起阅读器"
              className="hidden md:flex h-8 w-8 items-center justify-center rounded-full text-[var(--reader-muted)] transition-colors hover:bg-[var(--reader-hover)] hover:text-[var(--reader-ink)] cursor-pointer"
            >
              <PanelLeftClose size={15} />
            </button>
          )}
        </div>
      </div>

      {/* 目录或正文区 */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {readerTocOpen && (
          <nav
            aria-label="目录"
            className="reader-toc absolute inset-0 z-10 flex min-h-0 flex-col overflow-hidden bg-[var(--reader-bg)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--reader-border)] px-4 py-3 text-[13px]">
              <strong className="font-semibold text-[var(--reader-ink)]">
                全书目录
              </strong>
              <span className="tabular-nums text-[11px] text-[var(--reader-muted)]">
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
                      "grid w-full grid-cols-[minmax(80px,36%)_minmax(0,1fr)] items-center gap-2 rounded-[10px] px-3 py-2.5 text-left text-[13px] transition-colors cursor-pointer",
                      isCurrent
                        ? "bg-[var(--reader-accent)] font-semibold text-white [&_span]:text-white/75"
                        : "text-[var(--reader-ink)] hover:bg-[var(--reader-hover)]",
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
        )}
        <div inert={readerTocOpen} className="flex min-h-0 flex-1 flex-col">
          {readerSettingsOpen && (
            <ReaderSettings
              preferences={readerPreferences}
              onChange={(next) => {
                rememberPosition();
                onPreferencesChange(next);
              }}
            />
          )}

          {/* 章节切换栏 */}
          <div className="reader-chapter-nav flex shrink-0 items-center justify-between gap-2 border-b border-[var(--reader-border)] bg-[var(--reader-bg)] px-3 py-2">
            <button
              type="button"
              disabled={!readerBook || readerChapterNumber <= 1}
              onClick={() => onMoveReader(readerChapterNumber - 1)}
              aria-label="上一章"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--reader-hover)] text-[var(--reader-ink)] transition-[filter,transform] duration-200 hover:brightness-95 active:scale-90 disabled:opacity-35 cursor-pointer"
            >
              <ChevronLeft size={15} />
            </button>
            <div className="min-w-0 text-center leading-tight">
              <div className="text-[11px] font-medium tabular-nums text-[var(--reader-muted)]">
                {readerChapter ? `第 ${readerChapter.number} 章` : "—"}
              </div>
              <div className="truncate text-[13px] font-semibold text-[var(--reader-ink)]">
                {readerChapter?.title ??
                  (readerState === "loading" ? "正在读取…" : "无可读章节")}
              </div>
            </div>
            <button
              type="button"
              disabled={!readerBook || readerChapterNumber >= readerMaxChapter}
              onClick={() => onMoveReader(readerChapterNumber + 1)}
              aria-label="下一章"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--reader-hover)] text-[var(--reader-ink)] transition-[filter,transform] duration-200 hover:brightness-95 active:scale-90 disabled:opacity-35 cursor-pointer"
            >
              <ChevronRight size={15} />
            </button>
          </div>

          {!readingOnly && onReturnFromCitation && (
            <div className="flex items-center justify-between bg-amber/10 px-5 py-2 text-xs text-[var(--reader-ink)]">
              <span>正在查看引用原文</span>
              <button type="button" className="cursor-pointer font-semibold underline" onClick={onReturnFromCitation}>
                返回阅读位置
              </button>
            </div>
          )}
          {/* 正文滚动区 */}
          <article
            ref={copyRef}
            tabIndex={0}
            aria-label={readerFocused ? "正文，按回车切换工具栏，按 Esc 退出沉浸" : "正文"}
            onClick={(event) => {
              if (!(event.target as Element).closest("button, a")) toggleTools();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.target === event.currentTarget) toggleTools();
            }}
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
                <div className="mt-12 flex items-center justify-between border-t border-[var(--reader-border)] pt-6 font-sans text-[13px]">
                  <button
                    type="button"
                    disabled={readerChapterNumber <= 1}
                    onClick={() => onMoveReader(readerChapterNumber - 1)}
                    className="inline-flex h-9 items-center gap-1 rounded-full bg-[var(--reader-hover)] px-4 font-medium text-[var(--reader-ink)] transition-[filter,transform] duration-200 hover:brightness-95 active:scale-[0.96] disabled:opacity-35 cursor-pointer"
                  >
                    <ChevronLeft size={14} />
                    <span>上一章</span>
                  </button>
                  <button
                    type="button"
                    disabled={readerChapterNumber >= readerMaxChapter}
                    onClick={() => onMoveReader(readerChapterNumber + 1)}
                    className="inline-flex h-9 items-center gap-1 rounded-full bg-[var(--reader-accent)] px-4.5 font-medium text-white shadow-[0_1px_2px_rgb(0_0_0/0.12)] transition-[filter,transform] duration-200 hover:brightness-110 active:scale-[0.96] disabled:opacity-35 cursor-pointer"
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
        </div>
      </div>
      {readerFocused && <span className="reader-hint" role="status">轻点正文显示工具栏</span>}

      {/* 底部进度条 */}
      <div className="reader-footer relative flex h-9 shrink-0 items-center justify-between gap-3 border-t border-[var(--reader-border)] bg-[var(--reader-chrome)] px-4 text-[11px] tabular-nums text-[var(--reader-muted)]">
        <span className="absolute inset-x-0 top-0 h-[2px] bg-transparent" aria-hidden="true">
          <span
            className="block h-full rounded-r-full bg-[var(--reader-accent)] transition-[width] duration-700 ease-out"
            style={{ width: `${readPercent}%` }}
          />
        </span>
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
    return <h2 data-reader-block={index + 1} className="reader-subheading">{block.text}</h2>;
  }
  if (block.type === "quote") {
    return <blockquote data-reader-block={index + 1}>{block.text}</blockquote>;
  }
  if (block.type === "pre") {
    return <pre data-reader-block={index + 1}>{block.text}</pre>;
  }
  if (block.type === "figure") {
    return (
      <figure className="reader-figure">
        <div
          aria-hidden="true"
          className="mx-auto flex h-16 w-24 items-center justify-center rounded-xl bg-[var(--reader-quote-bg)] font-display text-sm text-[var(--reader-muted)]"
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
      className="reader-settings max-h-[60%] shrink-0 space-y-4 overflow-y-auto border-b border-[var(--reader-border)] bg-[var(--reader-chrome)] px-4 py-4 text-[13px] animate-rise"
    >
      <div className="grid gap-3">
        <label className="grid grid-cols-[40px_1fr_44px] items-center gap-2">
          <span className="text-[var(--reader-muted)]">字号</span>
          <input
            type="range"
            min="14"
            max={MAX_READER_FONT_SIZE}
            value={preferences.font_size}
            onChange={(event) => update({ font_size: Number(event.target.value) })}
            style={{ "--range-progress": `${((preferences.font_size - 14) / (MAX_READER_FONT_SIZE - 14)) * 100}%`, "--color-teal-archive": "var(--reader-accent)" } as CSSProperties}
            className="apple-range"
          />
          <output className="text-right tabular-nums text-[var(--reader-ink)]">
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
            style={{ "--range-progress": `${((preferences.line_height - 1.5) / 0.9) * 100}%`, "--color-teal-archive": "var(--reader-accent)" } as CSSProperties}
            className="apple-range"
          />
          <output className="text-right tabular-nums text-[var(--reader-ink)]">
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
            style={{ "--range-progress": `${((preferences.content_width - 520) / 380) * 100}%`, "--color-teal-archive": "var(--reader-accent)" } as CSSProperties}
            className="apple-range"
          />
          <output className="text-right tabular-nums text-[var(--reader-ink)]">
            {preferences.content_width}px
          </output>
        </label>
      </div>

      <div className="grid grid-cols-3 gap-2 pt-1" aria-label="阅读主题">
        {(
          [
            ["light", "原色", "bg-white border-black/10 text-[#1d1d1f] dark:bg-[#141416] dark:border-white/15 dark:text-[#e5e5ea]"],
            ["sepia", "纸张", "bg-[#f8f1e3] border-[#e3d6bd] text-[#4f321c]"],
            ["dark", "夜间", "bg-[#1c1c1e] border-white/10 text-[#e5e5ea]"],
          ] as const
        ).map(([theme, label, swatchClass]) => (
          <button
            key={theme}
            type="button"
            onClick={() => update({ theme })}
            className={cn(
              "flex flex-col items-center justify-center gap-1.5 rounded-xl py-2.5 text-[12px] font-medium transition-[box-shadow,color,transform] duration-200 active:scale-[0.97] cursor-pointer",
              preferences.theme === theme
                ? "bg-[var(--reader-bg)] text-[var(--reader-ink)] shadow-[0_0_0_2px_var(--reader-accent)]"
                : "bg-[var(--reader-hover)] text-[var(--reader-muted)] hover:text-[var(--reader-ink)]",
            )}
          >
            <span className={cn("flex h-7 w-7 items-center justify-center rounded-full border font-serif text-[12px]", swatchClass)}>
              Aa
            </span>
            <span>{label}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
