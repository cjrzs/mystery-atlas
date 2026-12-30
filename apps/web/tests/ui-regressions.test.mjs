import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const projectRoot = new URL("../../../", import.meta.url);

async function source(relativePath) {
  return readFile(new URL(relativePath, projectRoot), "utf8");
}

test("browser API calls stay on the web origin", async () => {
  const apiSource = await source("apps/web/src/lib/api.ts");
  const nextConfig = await source("apps/web/next.config.ts");

  assert.match(apiSource, /export const API_BASE = ["']\/api\/v1["'];/);
  assert.match(nextConfig, /source:\s*["']\/api\/v1\/:path\*["']/);
  assert.match(nextConfig, /destination:\s*`\$\{apiOrigin\}\/api\/v1\/:path\*`/);
});

test("development-only UI is hidden and extension attributes do not warn", async () => {
  const nextConfig = await source("apps/web/next.config.ts");
  const layout = await source("apps/web/src/app/layout.tsx");

  assert.match(nextConfig, /devIndicators:\s*false/);
  assert.match(layout, /<html lang="zh-CN" suppressHydrationWarning>/);
});

test("global command palette wires Ctrl+K search across the app", async () => {
  const header = await source("apps/web/src/components/app-header.tsx");
  const palette = await source("apps/web/src/components/layout/command-palette.tsx");
  const layout = await source("apps/web/src/app/layout.tsx");

  assert.match(layout, /CommandPaletteProvider/);
  assert.match(header, /useCommandPalette/);
  assert.match(header, /onClick=\{openSearch\}/);
  assert.match(palette, /event\.metaKey \|\| event\.ctrlKey/);
});

test("archive controls share one responsive toolbar row", async () => {
  const archiveBrowser = await source("apps/web/src/components/archive-browser.tsx");

  assert.match(archiveBrowser, /archive-toolbar-row/);
  assert.match(archiveBrowser, /archive-search/);
});

test("private library failures are scoped to the private tab", async () => {
  const archiveBrowser = await source("apps/web/src/components/archive-browser.tsx");

  assert.doesNotMatch(archiveBrowser, /setLoadError\([^)]*私人档案失败/);
  assert.match(archiveBrowser, /privateLoadError/);
  assert.match(archiveBrowser, /retryPrivateLibrary/);
});

test("public demo works appear only as an API failure fallback", async () => {
  const archiveBrowser = await source("apps/web/src/components/archive-browser.tsx");

  assert.match(archiveBrowser, /useState<ArchiveWork\[]>\(\[\]\)/);
  assert.match(archiveBrowser, /publicLoading/);
  assert.match(
    archiveBrowser,
    /\.catch\(\(\) => \{[\s\S]*setPublicWorks\(fallbackWorks\)/,
  );
});

test("private archives expose book-tag filters without source filters", async () => {
  const archiveBrowser = await source("apps/web/src/components/archive-browser.tsx");
  const apiTypes = await source("apps/web/src/lib/api.ts");

  assert.match(apiTypes, /tags:\s*string\[]/);
  assert.match(archiveBrowser, /privateItems\.flatMap\(\(item\) => item\.tags\)/);
  assert.match(archiveBrowser, /activePrivateFilter/);
  assert.match(archiveBrowser, /item\.tags\.includes\(activePrivateFilter\)/);
  assert.match(archiveBrowser, /privateFilters/);
  assert.doesNotMatch(archiveBrowser, /value:\s*"private_upload"/);
});

test("public archives expose filters from the tags on current books", async () => {
  const archiveBrowser = await source("apps/web/src/components/archive-browser.tsx");

  assert.match(archiveBrowser, /publicWorks\.flatMap\(\(work\) => work\.tags\)/);
  assert.match(archiveBrowser, /activeFilter/);
  assert.match(archiveBrowser, /work\.tags\.includes\(activeFilter\)/);
  assert.doesNotMatch(archiveBrowser, /const filters\s*=\s*\[/);
});

test("the removed fog harbor demo book is not exposed", async () => {
  const demoData = await source("apps/web/src/lib/demo-data.ts");
  const publicRouter = await source("apps/api/src/mystery_atlas_api/routers/public.py");

  assert.doesNotMatch(demoData, /title:\s*"雾港钟楼"/);
  assert.doesNotMatch(publicRouter, /from \.\.demo import/);
});

test("import confirmation only asks for archive type after AI metadata preparse", async () => {
  const importPage = await source("apps/web/src/app/library/import/page.tsx");
  const apiTypes = await source("apps/web/src/lib/api.ts");

  assert.match(apiTypes, /detected_tags:\s*string\[]/);
  assert.match(importPage, /AI 预解析结果/);
  assert.match(importPage, /封面、序章或目录/);
  assert.match(importPage, /item\.detected_tags\.join\("、"\)/);
  assert.match(importPage, /key=\{`\$\{item\.id\}:\$\{item\.stage\}`\}/);
  assert.doesNotMatch(importPage, /setTitle|setAuthor|setPublisher|setTranslator|setIsbn/);
  assert.match(
    importPage,
    /JSON\.stringify\(\{\s*visibility,\s*quoted_points:[^,]+,\s*model_source:[^,]+,\s*rights_confirmed:\s*visibility === "public",\s*\}\)/,
  );
});

test("low-confidence EPUB structure can be reviewed without losing source blocks", async () => {
  const importPage = await source("apps/web/src/app/library/import/page.tsx");
  const apiTypes = await source("apps/web/src/lib/api.ts");

  assert.match(apiTypes, /structure_requires_review:\s*boolean/);
  assert.match(apiTypes, /blocks\?:\s*ReaderBlock\[]/);
  assert.match(importPage, /请复核章节结构/);
  assert.match(importPage, /并入上一章/);
  assert.match(importPage, /从“\{heading\.title\}”处分拆/);
  assert.match(importPage, /`\/imports\/\$\{item\.id\}\/structure`/);
  assert.match(importPage, /method:\s*"PUT"/);
  assert.match(importPage, /保存结构并继续/);
});

test("import history stays lightweight and ignores stale refresh responses", async () => {
  const importPage = await source("apps/web/src/app/library/import/page.tsx");
  const apiTypes = await source("apps/web/src/lib/api.ts");

  assert.match(apiTypes, /type BookImportSummary = Omit<BookImport, "chapters" \| "structure_tree" \| "preview">/);
  assert.match(apiTypes, /export type BookImportStructure/);
  assert.match(importPage, /apiRequest<BookImportSummary\[]>\("\/imports"\)/);
  assert.match(importPage, /const requestId = \+\+refreshGeneration\.current/);
  assert.match(importPage, /if \(requestId !== refreshGeneration\.current\) return/);
  assert.doesNotMatch(importPage, /setInterval/);
  assert.match(
    importPage,
    /apiRequest<BookImportStructure>\(\s*`\/imports\/\$\{item\.id\}\/structure`/,
  );
});

test("successful upload and archive confirmation update the visible stage immediately", async () => {
  const importPage = await source("apps/web/src/app/library/import/page.tsx");
  const uploadHandler = importPage.slice(
    importPage.indexOf("const upload = async"),
    importPage.indexOf("if (loading)"),
  );
  const finalizeHandler = importPage.slice(
    importPage.indexOf("const finalize = async"),
    importPage.indexOf("return (", importPage.indexOf("const finalize = async")),
  );

  assert.doesNotMatch(uploadHandler, /await refreshImports\(\)/);
  assert.match(uploadHandler, /applyImport\(created\)/);
  assert.match(finalizeHandler, /const finalized = await apiRequest<BookImport>/);
  assert.match(finalizeHandler, /onChanged\(finalized\)/);
  assert.doesNotMatch(finalizeHandler, /await onChanged\(\)/);
  assert.match(importPage, /上传与入库进度/);
  assert.match(importPage, /已进入档案库/);
});

test("workbench analysis consoles use the selected book instead of demo fixtures", async () => {
  const workbench = await source("apps/web/src/components/workbench.tsx");
  const statusBanner = await source(
    "apps/web/src/components/workbench/analysis-status-banner.tsx",
  );
  const apiTypes = await source("apps/web/src/lib/api.ts");

  assert.doesNotMatch(workbench, /from ["']@\/lib\/demo-data["']/);
  assert.match(workbench, /`\/library\/\$\{libraryItemId\}`/);
  assert.match(workbench, /`\/works\/\$\{slug\}`/);
  assert.match(workbench, /\/analysis\?through_chapter=\$\{chapter\}/);
  assert.match(apiTypes, /job_id:\s*string\s*\|\s*null/);
  assert.match(apiTypes, /can_manage_retry:\s*boolean/);
  assert.match(apiTypes, /can_retry:\s*boolean/);
  assert.match(apiTypes, /can_restart:\s*boolean/);
  assert.match(apiTypes, /retry_hint:\s*string/);
  assert.match(workbench, /`\/analysis-jobs\/\$\{analysis\.job_id\}\/retry`/);
  assert.match(statusBanner, /analysis\?\.can_manage_retry/);
  assert.match(statusBanner, /重新分析/);
  assert.doesNotMatch(workbench, /window\.confirm/);
  assert.doesNotMatch(statusBanner, /重试失败阶段/);
  assert.doesNotMatch(statusBanner, /从头重新分析/);
  assert.match(statusBanner, /analysis\?\.retry_hint/);
  assert.match(
    statusBanner,
    /analysis\.status === "running" \|\| analysis\.status === "failed"/,
  );
  assert.doesNotMatch(workbench, /\/retry-stage/);
  assert.doesNotMatch(workbench, /\/restart/);
  assert.doesNotMatch(workbench, /\/analysis\/retry/);
  assert.doesNotMatch(workbench, /雾港钟楼|第二枚钟锤|沈砚|顾青禾/);
});

test("workbench and API do not log backend failures in the browser console", async () => {
  const files = [
    "apps/web/src/components/workbench.tsx",
    "apps/web/src/components/workbench/reader-panel.tsx",
    "apps/web/src/components/workbench/inspector-panel.tsx",
    "apps/web/src/components/workbench/analysis-status-banner.tsx",
    "apps/web/src/lib/api.ts",
  ];
  for (const path of files) {
    const content = await source(path);
    assert.doesNotMatch(content, /console\.(?:error|warn|log)/, `${path} should not call console`);
  }
});

test("reader preserves semantic blocks, themes, and focus preferences", async () => {
  const workbench = await source("apps/web/src/components/workbench.tsx");
  const readerPanel = await source("apps/web/src/components/workbench/reader-panel.tsx");
  const globalStyles = await source("apps/web/src/app/globals.css");
  const readerStyles = await source("apps/web/src/styles/reader.css");
  const apiTypes = await source("apps/web/src/lib/api.ts");

  assert.match(apiTypes, /type ReaderBlock/);
  assert.match(readerPanel, /ReaderBlockContent/);
  assert.match(readerPanel, /ReaderSettings/);
  assert.match(workbench, /readerFocused/);
  assert.match(workbench, /\/auth\/reader-preferences/);
  assert.match(globalStyles, /\.workbench-layout\.reader-focused/);
  assert.match(readerStyles, /text-indent:\s*2em/);
  assert.match(readerStyles, /--reader-content-width/);
});

test("immersive reader supports touch, keyboard exit and larger fonts", async () => {
  const panel = await source("apps/web/src/components/workbench/reader-panel.tsx");
  const utils = await source("apps/web/src/components/workbench/utils.ts");
  const styles = await source("apps/web/src/styles/reader.css");

  assert.match(panel, /data-immersive=\{readingOnly\}/);
  assert.match(panel, /event\.key === "Escape"/);
  assert.match(panel, /max=\{MAX_READER_FONT_SIZE\}/);
  assert.match(utils, /MAX_READER_FONT_SIZE = 36/);
  assert.match(styles, /touch-action:\s*pan-y pinch-zoom/);
});

test("reader loads one chapter at a time and prefetches adjacent chapters", async () => {
  const workbench = await source("apps/web/src/components/workbench.tsx");
  const apiTypes = await source("apps/web/src/lib/api.ts");

  assert.match(apiTypes, /type ReaderChapterSummary/);
  assert.match(apiTypes, /chapters:\s*ReaderChapterSummary\[\]/);
  assert.match(workbench, /readerChapterCache/);
  assert.match(
    workbench,
    /`\$\{readerPath\}\/chapters\/\$\{chapterNumber\}\$\{params\}`/,
  );
  assert.match(workbench, /prefetchReaderChapter/);
  assert.match(workbench, /displayedChapter - 1/);
  assert.match(workbench, /displayedChapter \+ 1/);
});

test("reader layout divider resizes the reading area and remembers its ratio", async () => {
  const workbench = await source("apps/web/src/components/workbench.tsx");
  const globalStyles = await source("apps/web/src/app/globals.css");

  assert.match(workbench, /READER_PANEL_RATIO_KEY/);
  assert.match(workbench, /localStorage\.getItem\(READER_PANEL_RATIO_KEY\)/);
  assert.match(workbench, /localStorage\.setItem\([\s\S]*READER_PANEL_RATIO_KEY/);
  assert.match(workbench, /reader-resize-handle/);
  assert.match(workbench, /role="separator"/);
  assert.match(workbench, /onPointerMove=/);
  assert.match(workbench, /onKeyDown=\{resizeReaderWithKeyboard\}/);
  assert.match(
    globalStyles,
    /\.workbench-layout\.reader-open\.inspector-open\s*\{[\s\S]*--reader-panel-width/,
  );
  assert.match(
    globalStyles,
    /\.reader-resize-handle\s*\{[\s\S]*cursor:\s*col-resize/,
  );
  assert.match(
    globalStyles,
    /@media \(max-width: 1180px\)[\s\S]*\.reader-resize-handle\s*\{\s*display:\s*none/,
  );
});

test("reader chapter title follows the resized panel while prose keeps its measure", async () => {
  const readerStyles = await source("apps/web/src/styles/reader.css");

  assert.match(
    readerStyles,
    /\.reader-copy > :not\(h1\)\s*\{[^}]*max-width:\s*var\(--reader-content-width\)/,
  );
  assert.match(
    readerStyles,
    /\.reader-copy > h1\s*\{[^}]*max-width:\s*none;[^}]*width:\s*100%/,
  );
  assert.match(
    readerStyles,
    /\.reader-copy p\s*\{[^}]*font-size:\s*var\(--reader-font-size\)/,
  );
});

test("reader exposes a chapter directory and resets scroll after chapter changes", async () => {
  const workbench = await source("apps/web/src/components/workbench.tsx");
  const readerPanel = await source("apps/web/src/components/workbench/reader-panel.tsx");
  const utils = await source("apps/web/src/components/workbench/utils.ts");

  assert.match(workbench, /readerTocOpen/);
  assert.match(readerPanel, /aria-label="目录"/);
  assert.match(readerPanel, /readerBook\?\.chapters\.map/);
  assert.match(workbench, /readerCopyRef\.current\?\.scrollTo\(\{[\s\S]*top:\s*0/);
  assert.match(utils, /structural_path:\s*item\.structural_path\s*\?\?\s*\[\]/);
  assert.match(readerPanel, /grid-cols-\[minmax\(80px,36%\)_minmax\(0,1fr\)\]/);
});

test("character graph preserves core layout and caches positions across updates", async () => {
  const graph = await source("apps/web/src/components/character-graph.tsx");

  assert.doesNotMatch(graph, /name:\s*["']circle["']/);
  assert.match(graph, /coreNodeIds/);
  assert.match(graph, /name:\s*["']cose["']/);
  assert.match(graph, /positionCacheRef/);
  assert.match(graph, /"font-size":\s*14/);
  assert.match(graph, /"font-size":\s*12/);
});

test("character graph system labels are normalized and displayed in Chinese", async () => {
  const graph = await source("apps/web/src/components/character-graph.tsx");
  const labels = await source("apps/web/src/lib/graph-labels.ts");
  const workbench = await source("apps/web/src/components/workbench.tsx");

  assert.match(labels, /professional:\s*"职业"/);
  assert.match(labels, /unknown:\s*"其他关系"/);
  assert.match(labels, /confirmed:\s*"已确认"/);
  assert.match(graph, /relationCategory\(edge\.kind\)/);
  assert.match(workbench, /relationKindGroups/);
  assert.match(workbench, /relationKindName\(category\)/);
  assert.doesNotMatch(workbench, /relationKindNames\[kind\]\s*\?\?\s*kind/);
});
