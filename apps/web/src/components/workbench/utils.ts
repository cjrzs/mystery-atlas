import type {
  ReaderBlock,
  ReaderBook,
  ReaderChapter,
  ReaderPreferences,
  WorkbenchAnalysis,
} from "@/lib/api";

export type MainView = "graph" | "timeline" | "chapters" | "clues";
export type InspectorTab = "details" | "evidence" | "assistant";
export type Selection = { type: "node" | "edge"; id: string };
export type LoadState = "loading" | "ready" | "error";

export const READER_PREFERENCES_KEY = "mystery-atlas:reader-preferences";
export const MAX_READER_FONT_SIZE = 36;
export const READER_PANEL_RATIO_KEY = "mystery-atlas:reader-panel-ratio";
export const DEFAULT_READER_PANEL_RATIO = 0.32;
export const MIN_READER_PANEL_WIDTH = 300;
export const READER_RESIZE_HANDLE_WIDTH = 8;
export const INSPECTOR_MIN_WIDTH = 340;
export const DATABASE_MIN_WIDTH_WITH_INSPECTOR = 460;
export const DATABASE_MIN_WIDTH_WITHOUT_INSPECTOR = 520;

export const defaultReaderPreferences: ReaderPreferences = {
  font_size: 17,
  line_height: 1.9,
  content_width: 720,
  theme: "sepia",
};

export function normalizeReaderPanelRatio(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_READER_PANEL_RATIO;
  return Math.min(0.9, Math.max(0.05, value));
}

export function normalizeReaderPreferences(value: unknown): ReaderPreferences {
  const candidate =
    value && typeof value === "object"
      ? (value as Partial<ReaderPreferences>)
      : {};
  const clamp = (
    number: unknown,
    minimum: number,
    maximum: number,
    fallback: number,
  ) =>
    typeof number === "number" && Number.isFinite(number)
      ? Math.min(maximum, Math.max(minimum, number))
      : fallback;
  const theme =
    candidate.theme === "light" ||
    candidate.theme === "sepia" ||
    candidate.theme === "dark"
      ? candidate.theme
      : defaultReaderPreferences.theme;

  return {
    font_size: Math.round(
      clamp(candidate.font_size, 14, MAX_READER_FONT_SIZE, defaultReaderPreferences.font_size),
    ),
    line_height: clamp(
      candidate.line_height,
      1.5,
      2.4,
      defaultReaderPreferences.line_height,
    ),
    content_width: Math.round(
      clamp(
        candidate.content_width,
        520,
        900,
        defaultReaderPreferences.content_width,
      ),
    ),
    theme,
  };
}

export function normalizedReaderBlocks(
  blocks: ReaderBlock[] | undefined,
  text: string,
): ReaderBlock[] {
  if (blocks?.length) return blocks;
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n+|\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => ({ type: "paragraph", text: paragraph }));
}

export function normalizeReaderBook(book: ReaderBook): ReaderBook {
  return {
    ...book,
    chapters: (book.chapters ?? []).map((item) => ({
      ...item,
      structural_path: item.structural_path ?? [],
    })),
  };
}

export function normalizeReaderChapter(chapter: ReaderChapter): ReaderChapter {
  return {
    ...chapter,
    blocks: chapter.blocks ?? [],
    structural_path: chapter.structural_path ?? [],
  };
}

export function analysisEmptyDetail(analysis: WorkbenchAnalysis | null): string {
  if (!analysis) return "正在读取这本书的分析状态。";
  if (analysis.status === "waiting_configuration") {
    return "分析任务正在等待模型配置，配置可用后会自动继续。";
  }
  if (analysis.status === "failed") {
    return analysis.error || "分析任务失败，请检查任务日志后重试。";
  }
  if (analysis.status === "queued" || analysis.status === "running") {
    return `结构化分析当前为 ${analysis.progress}%，数据生成后会自动显示在这里。`;
  }
  return "这本书在当前阅读章节之前还没有对应的结构化数据。";
}
