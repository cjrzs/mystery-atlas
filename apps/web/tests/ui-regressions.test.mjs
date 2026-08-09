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

test("the running web app proxies API requests", async () => {
  const response = await fetch("http://127.0.0.1:3100/api/v1/works");

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);
});

test("development-only UI is hidden and extension attributes do not warn", async () => {
  const nextConfig = await source("apps/web/next.config.ts");
  const layout = await source("apps/web/src/app/layout.tsx");

  assert.match(nextConfig, /devIndicators:\s*false/);
  assert.match(layout, /<html lang="zh-CN" suppressHydrationWarning>/);
});

test("archive controls share one responsive toolbar row", async () => {
  const archiveBrowser = await source("apps/web/src/components/archive-browser.tsx");
  const styles = await source("apps/web/src/app/globals.css");

  assert.match(archiveBrowser, /className="archive-toolbar-row"/);
  assert.match(styles, /\.archive-toolbar-row\s*\{[\s\S]*display:\s*flex/);
  assert.match(styles, /\.archive-search\s*\{[\s\S]*flex:\s*1/);
});

test("unused header and workbench search controls are removed", async () => {
  const appHeader = await source("apps/web/src/components/app-header.tsx");
  const workbench = await source("apps/web/src/components/workbench.tsx");
  const styles = await source("apps/web/src/app/globals.css");

  assert.doesNotMatch(appHeader, /global-search|搜索全部档案|Ctrl K/);
  assert.doesNotMatch(workbench, /aria-label="搜索本书"/);
  assert.doesNotMatch(styles, /\.global-search/);
  assert.match(
    styles,
    /\.app-header > \.account-menu,[\s\S]*margin-left:\s*auto/,
  );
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

test("private archives expose book-tag filters", async () => {
  const archiveBrowser = await source("apps/web/src/components/archive-browser.tsx");
  const apiTypes = await source("apps/web/src/lib/api.ts");

  assert.match(apiTypes, /tags:\s*string\[]/);
  assert.match(archiveBrowser, /privateItems\.flatMap\(\(item\) => item\.tags\)/);
  assert.match(archiveBrowser, /activePrivateFilter/);
  assert.match(archiveBrowser, /item\.tags\.includes\(activePrivateFilter\)/);
  assert.match(archiveBrowser, /scope === "private"[\s\S]*privateFilters\.map/);
  assert.doesNotMatch(archiveBrowser, /value:\s*"private_upload"/);
});

test("public archives expose filters from the tags on current books", async () => {
  const archiveBrowser = await source("apps/web/src/components/archive-browser.tsx");

  assert.match(archiveBrowser, /publicWorks\.flatMap\(\(work\) => work\.tags\)/);
  assert.match(archiveBrowser, /activeFilter/);
  assert.match(archiveBrowser, /work\.tags\.includes\(activeFilter\)/);
  assert.match(archiveBrowser, /scope === "public"[\s\S]*publicFilters\.map/);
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
    /JSON\.stringify\(\{\s*visibility,\s*rights_confirmed:\s*visibility === "public",\s*\}\)/,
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
    /apiRequest<BookImportStructure>\(`\/imports\/\$\{item\.id\}\/structure`\)/,
  );
  assert.doesNotMatch(
    importPage,
    /useEffect\(\(\) => \{\s*if \(!item\.structure_requires_review\)/,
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
  assert.match(workbench, /analysis\?\.can_manage_retry/);
  assert.match(workbench, /重新分析/);
  const retryHandler = workbench.slice(
    workbench.indexOf("const retryAnalysis"),
    workbench.indexOf("const backHref"),
  );
  assert.doesNotMatch(retryHandler, /window\.confirm/);
  assert.doesNotMatch(workbench, /重试失败阶段/);
  assert.doesNotMatch(workbench, /从头重新分析/);
  assert.match(workbench, /analysis\?\.retry_hint/);
  assert.match(
    workbench,
    /analysis\.status === "running" \|\| analysis\.status === "failed"/,
  );
  assert.doesNotMatch(workbench, /\/retry-stage/);
  assert.doesNotMatch(workbench, /\/restart/);
  assert.doesNotMatch(workbench, /\/analysis\/retry/);
  assert.doesNotMatch(workbench, /雾港钟楼|第二枚钟锤|沈砚|顾青禾/);
});

test("workbench does not log backend failures in the browser console", async () => {
  const workbench = await source("apps/web/src/components/workbench.tsx");
  const apiSource = await source("apps/web/src/lib/api.ts");

  assert.doesNotMatch(workbench, /console\.(?:error|warn|log)/);
  assert.doesNotMatch(apiSource, /console\.(?:error|warn|log)/);
});

test("reader preserves semantic blocks and exposes focus preferences", async () => {
  const workbench = await source("apps/web/src/components/workbench.tsx");
  const styles = await source("apps/web/src/app/globals.css");
  const apiTypes = await source("apps/web/src/lib/api.ts");

  assert.match(apiTypes, /type ReaderBlock/);
  assert.match(workbench, /ReaderBlockContent/);
  assert.match(workbench, /ReaderSettings/);
  assert.match(workbench, /readerFocused/);
  assert.match(workbench, /\/auth\/reader-preferences/);
  assert.match(styles, /\.workbench-grid\.reader-focused/);
  assert.match(styles, /text-indent:\s*2em/);
  assert.match(styles, /--reader-content-width/);
});

test("reader layout divider resizes the reading area and remembers its ratio", async () => {
  const workbench = await source("apps/web/src/components/workbench.tsx");
  const styles = await source("apps/web/src/app/globals.css");

  assert.match(workbench, /READER_PANEL_RATIO_KEY/);
  assert.match(
    workbench,
    /localStorage\.getItem\(READER_PANEL_RATIO_KEY\)/,
  );
  assert.match(
    workbench,
    /localStorage\.setItem\([\s\S]*READER_PANEL_RATIO_KEY/,
  );
  assert.match(workbench, /className="reader-resize-handle"/);
  assert.match(workbench, /role="separator"/);
  assert.match(workbench, /onPointerMove=/);
  assert.match(workbench, /onKeyDown=\{resizeReaderWithKeyboard\}/);
  assert.match(
    styles,
    /\.workbench-grid\.reader-open\.inspector-open\s*\{[\s\S]*--reader-panel-width/,
  );
  assert.match(
    styles,
    /\.reader-resize-handle\s*\{[\s\S]*cursor:\s*col-resize/,
  );
  assert.match(
    styles,
    /@media \(max-width: 1180px\)[\s\S]*\.reader-resize-handle\s*\{\s*display:\s*none/,
  );
});

test("reader chapter title follows the resized panel while prose keeps its measure", async () => {
  const styles = await source("apps/web/src/app/globals.css");

  assert.match(
    styles,
    /\.reader-copy > :not\(h1\)\s*\{[^}]*max-width:\s*var\(--reader-content-width\)/,
  );
  assert.match(
    styles,
    /\.reader-copy > h1\s*\{[^}]*max-width:\s*none;[^}]*width:\s*100%/,
  );
});

test("reader exposes a chapter directory and resets scroll after chapter changes", async () => {
  const workbench = await source("apps/web/src/components/workbench.tsx");
  const styles = await source("apps/web/src/app/globals.css");

  assert.match(workbench, /readerTocOpen/);
  assert.match(workbench, /aria-label="目录"/);
  assert.match(workbench, /readerBook\?\.chapters\.map/);
  assert.match(workbench, /ref=\{readerCopyRef\}/);
  assert.match(
    workbench,
    /readerCopyRef\.current\?\.scrollTo\(\{[\s\S]*top:\s*0/,
  );
  assert.match(workbench, /structural_path:\s*item\.structural_path\s*\?\?\s*\[\]/);
  assert.match(styles, /\.reader-toc\s*\{/);
  assert.match(
    styles,
    /\.reader-toc-list button\s*\{[^}]*grid-template-columns:\s*minmax\(80px, 38%\) minmax\(0, 1fr\)/,
  );
  assert.match(
    styles,
    /\.reader-toc-list button span\s*\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis/,
  );
});

test("reader loads one chapter at a time and prefetches adjacent chapters", async () => {
  const workbench = await source("apps/web/src/components/workbench.tsx");
  const apiTypes = await source("apps/web/src/lib/api.ts");

  assert.match(apiTypes, /type ReaderChapterSummary/);
  assert.match(apiTypes, /chapters:\s*ReaderChapterSummary\[\]/);
  assert.match(workbench, /readerChapterCache/);
  assert.match(
    workbench,
    /`\$\{readerPath\}\/chapters\/\$\{chapterNumber\}`/,
  );
  assert.match(workbench, /prefetchReaderChapter/);
  assert.match(workbench, /readerChapterNumber - 1/);
  assert.match(workbench, /readerChapterNumber \+ 1/);
});

test("character graph is organized around structural core people", async () => {
  const graph = await source("apps/web/src/components/character-graph.tsx");

  assert.doesNotMatch(graph, /name:\s*["']circle["']/);
  assert.match(graph, /coreNodeIds/);
  assert.match(graph, /name:\s*["']cose["']/);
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

test("workbench console text is larger without overriding reader copy preferences", async () => {
  const graph = await source("apps/web/src/components/character-graph.tsx");
  const styles = await source("apps/web/src/app/globals.css");

  assert.match(graph, /"font-size":\s*14/);
  assert.match(graph, /"font-size":\s*12/);
  assert.match(styles, /\.relation-filters button\s*\{[\s\S]*font-size:\s*11px/);
  assert.match(styles, /\.workbench-analysis-status small\s*\{[\s\S]*font-size:\s*11px/);
  assert.match(styles, /\.reader-copy p\s*\{[\s\S]*font-size:\s*var\(--reader-font-size\)/);
});
