"use client";

import {
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BookOpen,
  Clock3,
  Filter,
  Focus,
  GitBranch,
  ListTree,
  MessageSquareText,
  ShieldAlert,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import type { CharacterGraphHandle } from "@/components/character-graph";
import { useCommandPalette } from "@/components/layout/command-palette";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { useToast } from "@/components/ui/toast";
import { AnalysisStatusBanner } from "@/components/workbench/analysis-status-banner";
import {
  ChapterView,
  ClueView,
  TimelineView,
} from "@/components/workbench/analysis-views";
import { KnowledgeMap } from "@/components/workbench/knowledge-map";
import { InspectorPanel } from "@/components/workbench/inspector-panel";
import { ReaderPanel } from "@/components/workbench/reader-panel";
import {
  analysisEmptyDetail,
  DATABASE_MIN_WIDTH_WITH_INSPECTOR,
  DATABASE_MIN_WIDTH_WITHOUT_INSPECTOR,
  DEFAULT_READER_PANEL_RATIO,
  defaultReaderPreferences,
  INSPECTOR_MIN_WIDTH,
  MIN_READER_PANEL_WIDTH,
  normalizedReaderBlocks,
  normalizeReaderBook,
  normalizeReaderChapter,
  normalizeReaderPanelRatio,
  normalizeReaderPreferences,
  READER_PANEL_RATIO_KEY,
  READER_PREFERENCES_KEY,
  READER_RESIZE_HANDLE_WIDTH,
  type InspectorTab,
  type LoadState,
  type MainView,
  type Selection,
} from "@/components/workbench/utils";
import { WorkbenchTopbar } from "@/components/workbench/workbench-topbar";
import {
  apiRequest,
  type LibraryItem,
  type ReaderBook,
  type ReaderChapter,
  type ReaderPreferences,
  type WorkbenchAnalysis,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  relationCategory,
  relationCategoryOrder,
  relationKindName,
  type RelationCategory,
} from "@/lib/graph-labels";

type MobilePane = "reader" | "analysis" | "inspector";
type SpoilerPrompt =
  | { kind: "truth" }
  | { kind: "chapter"; targetChapter: number }
  | null;

export function Workbench({
  slug,
  libraryItemId,
}: {
  slug?: string;
  libraryItemId?: string;
}) {
  const { user } = useAuth();
  const { open: openSearch, setWorkbenchItems } = useCommandPalette();
  const toast = useToast();

  const [readerOpen, setReaderOpen] = useState(true);
  const [readerFocused, setReaderFocused] = useState(false);
  const [readerSettingsOpen, setReaderSettingsOpen] = useState(false);
  const [readerTocOpen, setReaderTocOpen] = useState(false);
  const [readerPreferences, setReaderPreferences] = useState<ReaderPreferences>(
    defaultReaderPreferences,
  );
  const [readerPreferencesOwner, setReaderPreferencesOwner] = useState("");
  const [readerPanelRatio, setReaderPanelRatio] = useState(
    DEFAULT_READER_PANEL_RATIO,
  );
  const [readerPanelRatioReady, setReaderPanelRatioReady] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [tabletInspectorOpen, setTabletInspectorOpen] = useState(false);
  const [mobilePane, setMobilePane] = useState<MobilePane>("reader");
  const [mainView, setMainView] = useState<MainView>("graph");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("details");
  const [chapter, setChapter] = useState(1);
  const [truthMode, setTruthMode] = useState(false);
  const [spoilerPrompt, setSpoilerPrompt] = useState<SpoilerPrompt>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [visibleKinds, setVisibleKinds] = useState<Set<string>>(new Set());
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<
    { role: "user" | "assistant"; text: string }[]
  >([]);
  const [readerBook, setReaderBook] = useState<ReaderBook | null>(null);
  const [readerChapter, setReaderChapter] = useState<ReaderChapter | null>(
    null,
  );
  const [readerState, setReaderState] = useState<LoadState>("loading");
  const [readerError, setReaderError] = useState("");
  const [readerChapterNumber, setReaderChapterNumber] = useState(1);
  const [libraryRecordId, setLibraryRecordId] = useState<string | null>(
    libraryItemId ?? null,
  );
  const [loadedAnalysis, setAnalysis] = useState<WorkbenchAnalysis | null>(
    null,
  );
  const analysis =
    loadedAnalysis?.through_chapter === chapter &&
    loadedAnalysis.work_id === readerBook?.work_id
      ? loadedAnalysis
      : null;
  const [analysisState, setAnalysisState] = useState<LoadState>("loading");
  const [analysisError, setAnalysisError] = useState("");
  const [analysisRefresh, setAnalysisRefresh] = useState(0);
  const [retryingAnalysis, setRetryingAnalysis] = useState(false);

  const analysisWorkId = useRef<string | null>(null);
  const workbenchGridRef = useRef<HTMLDivElement | null>(null);
  const readerPanelRef = useRef<HTMLElement | null>(null);
  const readerCopyRef = useRef<HTMLElement | null>(null);
  const graphHandleRef = useRef<CharacterGraphHandle | null>(null);
  const readerChapterCache = useRef(new Map<string, ReaderChapter>());
  const readerChapterRequests = useRef(
    new Map<string, Promise<ReaderChapter>>(),
  );
  const currentPreferencesOwner = user?.id ?? "guest";
  const readerPath = libraryItemId
    ? `/library/${libraryItemId}/reader`
    : slug
      ? `/works/${slug}/reader`
      : "";

  // 阅读偏好加载
  useEffect(() => {
    let active = true;
    const stored = window.localStorage.getItem(READER_PREFERENCES_KEY);
    let localPreferences = defaultReaderPreferences;
    if (stored) {
      try {
        localPreferences = normalizeReaderPreferences(JSON.parse(stored));
      } catch {
        localPreferences = defaultReaderPreferences;
      }
    }
    if (!user) {
      Promise.resolve().then(() => {
        if (!active) return;
        setReaderPreferences(localPreferences);
        setReaderPreferencesOwner("guest");
      });
      return () => {
        active = false;
      };
    }
    apiRequest<ReaderPreferences>("/auth/reader-preferences")
      .then((preferences) => {
        if (!active) return;
        setReaderPreferences(normalizeReaderPreferences(preferences));
        setReaderPreferencesOwner(user.id);
      })
      .catch(() => {
        if (!active) return;
        setReaderPreferences(localPreferences);
        setReaderPreferencesOwner(user.id);
      });
    return () => {
      active = false;
    };
  }, [user]);

  // 阅读偏好保存（本地 + 登录同步）
  useEffect(() => {
    if (readerPreferencesOwner !== currentPreferencesOwner) return;
    window.localStorage.setItem(
      READER_PREFERENCES_KEY,
      JSON.stringify(readerPreferences),
    );
    if (!user) return;
    const timer = window.setTimeout(() => {
      void apiRequest<ReaderPreferences>("/auth/reader-preferences", {
        method: "PATCH",
        body: JSON.stringify(readerPreferences),
      }).catch(() => undefined);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [
    currentPreferencesOwner,
    readerPreferences,
    readerPreferencesOwner,
    user,
  ]);

  // 阅读器分栏比例恢复与记忆
  useEffect(() => {
    let active = true;
    const stored = window.localStorage.getItem(READER_PANEL_RATIO_KEY);
    Promise.resolve().then(() => {
      if (!active) return;
      if (stored !== null) {
        setReaderPanelRatio(normalizeReaderPanelRatio(Number(stored)));
      }
      setReaderPanelRatioReady(true);
    });
    return () => {
      active = false;
      document.body.classList.remove("select-none");
    };
  }, []);

  useEffect(() => {
    if (!readerPanelRatioReady) return;
    window.localStorage.setItem(
      READER_PANEL_RATIO_KEY,
      String(readerPanelRatio),
    );
  }, [readerPanelRatio, readerPanelRatioReady]);

  // 读取书目目录与个人阅读进度
  useEffect(() => {
    if (!readerPath) return;
    let active = true;
    apiRequest<ReaderBook>(readerPath)
      .then(async (book) => {
        if (!active) return;
        const normalizedBook = normalizeReaderBook(book);
        let startingChapter = 1;
        if (user && normalizedBook.visibility === "public" && !libraryItemId) {
          try {
            const record = await apiRequest<LibraryItem>(
              `/library/public/${normalizedBook.edition_id}`,
              { method: "POST" },
            );
            if (!active) return;
            setLibraryRecordId(record.id);
            startingChapter = record.current_chapter;
          } catch {
            startingChapter = 1;
          }
        }
        const maxChapter = Math.max(normalizedBook.chapters.length, 1);
        const boundedChapter = Math.max(
          1,
          Math.min(startingChapter, maxChapter),
        );
        setReaderBook(normalizedBook);
        setReaderChapterNumber(boundedChapter);
        setChapter(boundedChapter);
      })
      .catch((caught) => {
        if (!active) return;
        setReaderBook(null);
        setReaderChapter(null);
        setReaderState("error");
        setReaderError(
          caught instanceof Error ? caught.message : "无法读取这本书的正文",
        );
      });
    return () => {
      active = false;
    };
  }, [libraryItemId, readerPath, user]);

  // 按需加载当前章节正文，并静默预加载前后相邻章节
  useEffect(() => {
    if (!readerBook || !readerPath) return;
    let active = true;

    const cacheKey = (chapterNumber: number) =>
      `${readerBook.edition_id}:${chapterNumber}`;
    const fetchReaderChapter = (chapterNumber: number) => {
      const key = cacheKey(chapterNumber);
      const cached = readerChapterCache.current.get(key);
      if (cached) return Promise.resolve(cached);
      const pending = readerChapterRequests.current.get(key);
      if (pending) return pending;

      const request = apiRequest<ReaderChapter>(
        `${readerPath}/chapters/${chapterNumber}`,
      )
        .then(normalizeReaderChapter)
        .then((loadedChapter) => {
          readerChapterCache.current.set(key, loadedChapter);
          return loadedChapter;
        })
        .finally(() => {
          readerChapterRequests.current.delete(key);
        });
      readerChapterRequests.current.set(key, request);
      return request;
    };
    const prefetchReaderChapter = (chapterNumber: number) => {
      if (!readerBook.chapters.some((item) => item.number === chapterNumber)) {
        return;
      }
      void fetchReaderChapter(chapterNumber).catch(() => undefined);
    };

    const loadReaderChapter = async () => {
      const key = cacheKey(readerChapterNumber);
      const cached = readerChapterCache.current.get(key);
      setReaderError("");
      if (cached) {
        setReaderChapter(cached);
        setReaderState("ready");
      } else {
        setReaderChapter(null);
        setReaderState("loading");
        try {
          const loadedChapter = await fetchReaderChapter(readerChapterNumber);
          if (!active) return;
          setReaderChapter(loadedChapter);
          setReaderState("ready");
        } catch (caught) {
          if (!active) return;
          setReaderChapter(null);
          setReaderState("error");
          setReaderError(
            caught instanceof Error ? caught.message : "无法读取这一章的正文",
          );
          return;
        }
      }

      for (const adjacentChapter of [
        readerChapterNumber - 1,
        readerChapterNumber + 1,
      ]) {
        prefetchReaderChapter(adjacentChapter);
      }
    };

    const timer = window.setTimeout(() => {
      void loadReaderChapter();
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [readerBook, readerChapterNumber, readerPath]);

  // 读取结构化分析（按防剧透截止章）
  useEffect(() => {
    if (!readerBook || (!slug && !libraryItemId)) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const basePath = libraryItemId
      ? `/library/${libraryItemId}`
      : `/works/${slug}`;

    const loadAnalysis = async () => {
      try {
        const payload = await apiRequest<WorkbenchAnalysis>(
          `${basePath}/analysis?through_chapter=${chapter}`,
        );
        if (!active) return;
        const graphKey = [
          payload.work_id,
          payload.through_chapter,
          payload.status,
        ].join("/");
        if (analysisWorkId.current !== graphKey) {
          analysisWorkId.current = graphKey;
          setVisibleKinds(
            new Set(payload.graph.edges.map((item) => item.kind)),
          );
          setMessages([]);
        }
        setSelection((current) => {
          const stillExists =
            current?.type === "node"
              ? payload.graph.nodes.some((item) => item.id === current.id)
              : payload.graph.edges.some((item) => item.id === current?.id);
          if (current && stillExists) return current;
          const degrees = new Map<string, number>();
          for (const edge of payload.graph.edges) {
            for (const id of [edge.source, edge.target])
              degrees.set(id, (degrees.get(id) ?? 0) + 1);
          }
          const firstNode =
            payload.graph.nodes.find((n) => n.category === "case") ??
            [...payload.graph.nodes].sort(
              (a, b) => (degrees.get(b.id) ?? 0) - (degrees.get(a.id) ?? 0),
            )[0];
          return firstNode ? { type: "node", id: firstNode.id } : null;
        });
        setAnalysis(payload);
        setAnalysisState("ready");
        setAnalysisError("");
        if (payload.status === "queued" || payload.status === "running") {
          timer = setTimeout(loadAnalysis, 2000);
        }
      } catch (caught) {
        if (!active) return;
        setAnalysisState("error");
        setAnalysisError(
          caught instanceof Error
            ? caught.message
            : "无法读取这本书的结构化分析",
        );
      }
    };

    void loadAnalysis();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [analysisRefresh, chapter, libraryItemId, readerBook, slug]);

  const readerMaxChapter = Math.max(readerBook?.chapters.length ?? 0, 1);
  const readerBlocks = readerChapter
    ? normalizedReaderBlocks(readerChapter.blocks, readerChapter.text)
    : [];

  useEffect(() => {
    readerCopyRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [readerChapterNumber]);

  const moveReader = useCallback(
    (next: number) => {
      const bounded = Math.max(1, Math.min(readerMaxChapter, next));
      setReaderChapterNumber(bounded);
      if (!truthMode) {
        setChapter(bounded);
      }
      if (libraryRecordId) {
        void apiRequest(`/library/${libraryRecordId}/progress`, {
          method: "PATCH",
          body: JSON.stringify({
            current_chapter: bounded,
            progress: bounded / readerMaxChapter,
          }),
        }).catch(() => undefined);
      }
    },
    [libraryRecordId, readerMaxChapter, truthMode],
  );

  // 向全局 Ctrl+K 命令搜索注册本书防剧透范围内的已出场人物与章节
  useEffect(() => {
    if (!readerBook) {
      setWorkbenchItems([]);
      return;
    }
    const items = [
      ...(analysis?.graph.nodes ?? [])
        .filter((node) => node.first_chapter <= chapter)
        .map((node) => ({
          id: `node-${node.id}`,
          group: "person" as const,
          title: node.name,
          subtitle: `${node.role || "人物"} · 第 ${node.first_chapter} 章首次出场`,
          onSelect: () => {
            setMainView("graph");
            setSelection({ type: "node", id: node.id });
            setInspectorOpen(true);
            setInspectorTab("details");
            setTabletInspectorOpen(true);
            setMobilePane("inspector");
          },
        })),
      ...readerBook.chapters.map((ch) => ({
        id: `ch-${ch.number}`,
        group: "chapter" as const,
        title: `第 ${ch.number} 章 · ${ch.title || `第 ${ch.number} 章`}`,
        subtitle: ch.structural_path.slice(0, -1).join(" › ") || "跳转本章正文",
        onSelect: () => {
          moveReader(ch.number);
          setReaderOpen(true);
          setMobilePane("reader");
        },
      })),
    ];
    setWorkbenchItems(items);
    return () => setWorkbenchItems([]);
  }, [analysis, chapter, moveReader, readerBook, setWorkbenchItems]);

  const selectedCharacter =
    selection?.type === "node"
      ? analysis?.graph.nodes.find((item) => item.id === selection.id)
      : undefined;
  const selectedRelation =
    selection?.type === "edge"
      ? analysis?.graph.edges.find((item) => item.id === selection.id)
      : undefined;
  const visibleEvidence = analysis?.evidence ?? [];

  const relationKindGroups = useMemo(() => {
    const grouped = new Map<RelationCategory, Set<string>>();
    for (const edge of analysis?.graph.edges ?? []) {
      const category = relationCategory(edge.kind);
      const kinds = grouped.get(category) ?? new Set<string>();
      kinds.add(edge.kind);
      grouped.set(category, kinds);
    }
    return relationCategoryOrder.flatMap((category) => {
      const kinds = grouped.get(category);
      return kinds ? [{ category, kinds: [...kinds] }] : [];
    });
  }, [analysis]);

  const updateReaderPanelRatio = useCallback(
    (clientX: number) => {
      const grid = workbenchGridRef.current;
      if (!grid) return;
      const bounds = grid.getBoundingClientRect();
      if (bounds.width <= 0) return;
      const databaseMinWidth = inspectorOpen
        ? DATABASE_MIN_WIDTH_WITH_INSPECTOR
        : DATABASE_MIN_WIDTH_WITHOUT_INSPECTOR;
      const inspectorMinWidth = inspectorOpen ? INSPECTOR_MIN_WIDTH : 0;
      const maximumWidth = Math.max(
        MIN_READER_PANEL_WIDTH,
        bounds.width -
          databaseMinWidth -
          inspectorMinWidth -
          READER_RESIZE_HANDLE_WIDTH,
      );
      const nextWidth = Math.min(
        maximumWidth,
        Math.max(MIN_READER_PANEL_WIDTH, clientX - bounds.left),
      );
      setReaderPanelRatio(normalizeReaderPanelRatio(nextWidth / bounds.width));
    },
    [inspectorOpen],
  );

  const beginReaderResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    document.body.classList.add("select-none");
    updateReaderPanelRatio(event.clientX);
  };

  const finishReaderResize = () => {
    document.body.classList.remove("select-none");
  };

  const resizeReaderWithKeyboard = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const grid = workbenchGridRef.current;
    const reader = readerPanelRef.current;
    if (!grid || !reader) return;
    event.preventDefault();
    const gridBounds = grid.getBoundingClientRect();
    const readerWidth = reader.getBoundingClientRect().width;
    const direction = event.key === "ArrowLeft" ? -1 : 1;
    const step = event.shiftKey ? 64 : 24;
    updateReaderPanelRatio(gridBounds.left + readerWidth + direction * step);
  };

  const handleGraphSelect = useCallback((nextSelection: Selection) => {
    setSelection(nextSelection);
    if (window.matchMedia("(max-width: 767px)").matches)
      setMobilePane("inspector");
    setInspectorOpen(true);
    setInspectorTab("details");
    setTabletInspectorOpen(true);
  }, []);

  const toggleRelationKinds = (kinds: string[]) => {
    setVisibleKinds((current) => {
      const next = new Set(current);
      const allVisible = kinds.every((kind) => next.has(kind));
      for (const kind of kinds) {
        if (allVisible) next.delete(kind);
        else next.add(kind);
      }
      return next;
    });
  };

  const handleChapterHorizonChange = (nextChapter: number) => {
    if (nextChapter > readerChapterNumber && !truthMode) {
      setSpoilerPrompt({ kind: "chapter", targetChapter: nextChapter });
      return;
    }
    setChapter(nextChapter);
  };

  const handleToggleTruthMode = () => {
    if (!truthMode) {
      setSpoilerPrompt({ kind: "truth" });
    } else {
      setTruthMode(false);
      setChapter(readerChapterNumber);
      toast.push("已退出真相模式，恢复按当前章节显示", "info");
    }
  };

  const confirmSpoilerPrompt = () => {
    if (!spoilerPrompt) return;
    if (spoilerPrompt.kind === "truth") {
      setSelection(null);
      setTruthMode(true);
      setChapter(readerMaxChapter);
      toast.push("已进入全书真相模式", "info");
    } else {
      setChapter(spoilerPrompt.targetChapter);
    }
    setSpoilerPrompt(null);
  };

  const askAssistant = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || !readerBook) return;
    const searchableEvidence = visibleEvidence.filter((item) =>
      `${item.title}${item.summary}${item.excerpt}`.includes(trimmed),
    );
    const sources =
      searchableEvidence.length > 0
        ? searchableEvidence.slice(0, 3)
        : visibleEvidence.slice(0, 3);
    const answer =
      sources.length > 0
        ? `截至第 ${chapter} 章，《${readerBook.work_title}》的当前结构化证据包括：${sources
            .map((item) => `“${item.title}”——${item.summary}`)
            .join("；")}`
        : `《${readerBook.work_title}》目前分析到 ${analysis?.progress ?? 0}%，第 ${chapter} 章之前还没有可供回答的结构化证据。`;
    setMessages((current) => [
      ...current,
      { role: "user", text: trimmed },
      { role: "assistant", text: answer },
    ]);
    setQuestion("");
  };

  const retryAnalysis = async () => {
    if (!analysis?.job_id || !analysis.can_manage_retry) return;
    setRetryingAnalysis(true);
    try {
      await apiRequest(
        `/analysis-jobs/${analysis.job_id}/${analysis.can_reanalyze ? "reanalyze" : "retry"}`,
        {
          method: "POST",
        },
      );
      setAnalysisRefresh((current) => current + 1);
      toast.push("已重新启动结构化分析任务", "success");
    } catch (caught) {
      setAnalysisError(
        caught instanceof Error ? caught.message : "无法重新启动分析任务",
      );
      setAnalysisState("error");
    } finally {
      setRetryingAnalysis(false);
    }
  };

  const backHref = libraryItemId ? "/?scope=private" : "/";
  const workTitle =
    readerBook?.work_title ??
    (readerState === "loading" ? "正在读取书籍…" : "书籍不可用");
  const workbenchStyle = {
    "--reader-panel-width": `${readerPanelRatio * 100}%`,
  } as CSSProperties;

  const jumpToChapterAndRead = useCallback(
    (targetChapter: number) => {
      moveReader(targetChapter);
      setReaderOpen(true);
      setReaderTocOpen(false);
      setMobilePane("reader");
    },
    [moveReader],
  );

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-paper">
      <WorkbenchTopbar
        backHref={backHref}
        workTitle={workTitle}
        readerBook={readerBook}
        readerState={readerState}
        chapter={chapter}
        readerMaxChapter={readerMaxChapter}
        truthMode={truthMode}
        onChapterChange={handleChapterHorizonChange}
        onToggleTruthMode={handleToggleTruthMode}
        onOpenSearch={openSearch}
      />

      {/* 主工作区：桌面三栏拖拽 / 平板双栏+抽屉 / 手机底栏三视图 */}
      <div
        ref={workbenchGridRef}
        style={workbenchStyle}
        className={cn(
          "workbench-layout relative min-h-0 flex-1 overflow-hidden",
          readerOpen && "reader-open",
          inspectorOpen && "inspector-open",
          readerFocused && "reader-focused",
        )}
      >
        {/* 左侧阅读器 */}
        {(readerOpen || mobilePane === "reader") && (
          <ReaderPanel
            panelRef={readerPanelRef}
            copyRef={readerCopyRef}
            readerBook={readerBook}
            readerChapter={readerChapter ?? undefined}
            readerBlocks={readerBlocks}
            readerState={readerState}
            readerError={readerError}
            readerChapterNumber={readerChapterNumber}
            readerMaxChapter={readerMaxChapter}
            readerPreferences={readerPreferences}
            readerTocOpen={readerTocOpen}
            readerSettingsOpen={readerSettingsOpen}
            readerFocused={readerFocused}
            onToggleToc={() => {
              setReaderTocOpen((prev) => !prev);
              setReaderSettingsOpen(false);
            }}
            onToggleSettings={() => {
              setReaderSettingsOpen((prev) => !prev);
              setReaderTocOpen(false);
            }}
            onToggleFocus={() => {
              setReaderOpen(true);
              setReaderFocused((prev) => !prev);
            }}
            onCloseReader={() => setReaderOpen(false)}
            onPreferencesChange={setReaderPreferences}
            onMoveReader={moveReader}
            className={cn(
              mobilePane !== "reader" && "hidden md:flex",
              !readerOpen && "md:hidden",
            )}
          />
        )}

        {/* 桌面拖拽分隔条 */}
        {readerOpen && !readerFocused && (
          <div
            role="separator"
            tabIndex={0}
            aria-label="调整阅读区宽度"
            aria-orientation="vertical"
            aria-valuemin={5}
            aria-valuemax={90}
            aria-valuenow={Math.round(readerPanelRatio * 100)}
            aria-valuetext={`阅读区占工作台 ${Math.round(readerPanelRatio * 100)}%`}
            title="拖动或用左右方向键调整阅读区宽度"
            onKeyDown={resizeReaderWithKeyboard}
            onLostPointerCapture={finishReaderResize}
            onPointerCancel={finishReaderResize}
            onPointerDown={beginReaderResize}
            onPointerMove={(event) => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId))
                return;
              updateReaderPanelRatio(event.clientX);
            }}
            onPointerUp={finishReaderResize}
            className="reader-resize-handle group relative z-10 flex items-center justify-center bg-paper hover:bg-teal-soft transition-colors"
          >
            <span className="h-10 w-1 rounded-full bg-line-strong group-hover:bg-teal-archive transition-colors" />
          </div>
        )}

        {/* 中央分析主舞台 */}
        {!readerFocused && (
          <section
            aria-label="结构化分析工作区"
            className={cn(
              "flex min-h-0 flex-1 flex-col overflow-hidden bg-paper",
              mobilePane !== "analysis" && "hidden md:flex",
            )}
          >
            {/* 视图切换工具条 */}
            <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-line bg-surface px-3">
              {!readerOpen && (
                <button
                  type="button"
                  onClick={() => setReaderOpen(true)}
                  title="展开阅读器"
                  aria-label="展开阅读器"
                  className="hidden md:flex h-7 w-7 items-center justify-center rounded-md border border-line bg-paper text-ink-muted hover:text-teal-archive cursor-pointer"
                >
                  <BookOpen size={15} />
                </button>
              )}

              <nav
                aria-label="分析视图"
                className="flex items-center gap-1 overflow-x-auto"
              >
                {(
                  [
                    ["graph", "知识图谱", Users],
                    ["timeline", "时间线", Clock3],
                    ["chapters", "章节线", ListTree],
                    ["clues", "线索板", GitBranch],
                  ] as const
                ).map(([view, label, Icon]) => (
                  <button
                    key={view}
                    type="button"
                    onClick={() => setMainView(view)}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer",
                      mainView === view
                        ? "bg-teal-soft text-teal-archive"
                        : "text-ink-muted hover:bg-paper-muted hover:text-ink",
                    )}
                  >
                    <Icon size={14} />
                    <span>{label}</span>
                  </button>
                ))}
              </nav>

              <div className="flex-1" />

              {mainView === "graph" && (
                <button
                  type="button"
                  onClick={() => graphHandleRef.current?.focusSelected()}
                  title="聚焦当前节点"
                  aria-label="聚焦当前节点"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-paper-muted hover:text-teal-archive cursor-pointer"
                >
                  <Focus size={15} />
                </button>
              )}

              {/* 平板端抽屉唤起按钮 */}
              <button
                type="button"
                onClick={() => setTabletInspectorOpen((prev) => !prev)}
                title="打开详情与助手面板"
                aria-label="打开详情与助手面板"
                className="hidden md:flex xl:hidden h-7 items-center gap-1 rounded-md border border-line bg-paper px-2 text-xs font-medium text-ink hover:border-teal-archive cursor-pointer"
              >
                <MessageSquareText size={14} className="text-teal-archive" />
                <span>详情</span>
              </button>

              {/* 桌面端折叠后重新展开按钮 */}
              {!inspectorOpen && (
                <button
                  type="button"
                  onClick={() => setInspectorOpen(true)}
                  title="展开分析面板"
                  aria-label="展开分析面板"
                  className="hidden xl:flex h-7 w-7 items-center justify-center rounded-md border border-line bg-paper text-ink-muted hover:text-teal-archive cursor-pointer"
                >
                  <MessageSquareText size={15} />
                </button>
              )}
            </div>

            <AnalysisStatusBanner
              analysis={analysis}
              state={analysisState}
              retrying={retryingAnalysis}
              onRetry={() => void retryAnalysis()}
            />

            {analysisState === "error" ? (
              <div className="flex flex-1 items-center justify-center p-6">
                <EmptyState
                  title="结构化分析读取失败"
                  description={analysisError}
                />
              </div>
            ) : mainView === "graph" ? (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {analysis && analysis.graph.nodes.length > 0 ? (
                  <KnowledgeMap
                    graph={analysis.graph}
                    controls={graphHandleRef}
                    key={analysis.through_chapter + "-" + (selection?.id ?? "")}
                    selected={selection}
                    visibleKinds={visibleKinds}
                    onSelect={(next) =>
                      next ? handleGraphSelect(next) : setSelection(null)
                    }
                    filters={
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface/75 px-3.5 py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-subtle">
                            <Filter size={12} />
                            <span>关系筛选</span>
                          </span>
                          {relationKindGroups.map(({ category, kinds }) => {
                            const active = kinds.every((kind) =>
                              visibleKinds.has(kind),
                            );
                            return (
                              <button
                                key={category}
                                type="button"
                                onClick={() => toggleRelationKinds(kinds)}
                                className={cn(
                                  "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                                  active
                                    ? "border-teal-archive/40 bg-teal-soft text-teal-archive"
                                    : "border-line bg-surface text-ink-subtle hover:text-ink",
                                )}
                              >
                                {relationKindName(category)}
                              </button>
                            );
                          })}
                        </div>

                        <div className="hidden sm:flex items-center gap-3 text-[11px] text-ink-muted">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-0.5 w-4 bg-ink-muted" />
                            <span>已确认</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-0 w-4 border-t-2 border-dashed border-ink-muted" />
                            <span>推测</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-0 w-4 border-t-2 border-dotted border-crimson" />
                            <span>存疑</span>
                          </span>
                        </div>
                      </div>
                    }
                  />
                ) : (
                  <div className="flex flex-1 items-center justify-center p-6">
                    <EmptyState
                      icon={<Users size={20} />}
                      title="暂无知识图谱"
                      description={analysisEmptyDetail(analysis)}
                    />
                  </div>
                )}
              </div>
            ) : mainView === "timeline" ? (
              <TimelineView
                items={analysis?.timeline ?? []}
                events={
                  analysis?.graph.nodes.filter(
                    (n) => n.category === "event" && n.order > 0,
                  ) ?? []
                }
                detail={analysisEmptyDetail(analysis)}
                onJumpChapter={jumpToChapterAndRead}
              />
            ) : mainView === "chapters" ? (
              <ChapterView
                items={analysis?.chapters ?? []}
                book={readerBook}
                detail={analysisEmptyDetail(analysis)}
                onJumpChapter={jumpToChapterAndRead}
              />
            ) : (
              <ClueView
                items={visibleEvidence}
                detail={analysisEmptyDetail(analysis)}
                onJumpChapter={jumpToChapterAndRead}
              />
            )}
          </section>
        )}

        {/* 右侧审查面板：桌面常驻 / 手机作为第三个页签 */}
        {!readerFocused && (inspectorOpen || mobilePane === "inspector") && (
          <InspectorPanel
            tab={inspectorTab}
            onTabChange={setInspectorTab}
            onClose={() => setInspectorOpen(false)}
            analysis={analysis}
            readerBook={readerBook}
            chapter={chapter}
            selectedCharacter={selectedCharacter}
            selectedRelation={selectedRelation}
            visibleEvidence={visibleEvidence}
            onSelectEntity={(next) => {
              setSelection(next);
              setInspectorTab("details");
            }}
            onJumpChapter={jumpToChapterAndRead}
            question={question}
            onQuestionChange={setQuestion}
            messages={messages}
            onAskAssistant={askAssistant}
            className={cn(
              mobilePane === "inspector"
                ? "flex md:hidden xl:flex"
                : "hidden xl:flex",
              !inspectorOpen && "xl:hidden",
            )}
          />
        )}

        {/* 平板端（769px~1180px）右侧滑出抽屉 */}
        {!readerFocused && tabletInspectorOpen && (
          <div
            className="fixed inset-0 z-40 hidden md:flex xl:hidden justify-end bg-ink/35 backdrop-blur-[1px]"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                setTabletInspectorOpen(false);
              }
            }}
          >
            <div className="relative flex h-full w-96 max-w-[90vw] flex-col bg-surface shadow-2xl">
              <button
                type="button"
                onClick={() => setTabletInspectorOpen(false)}
                aria-label="关闭侧滑详情"
                className="absolute right-2.5 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-paper-muted hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
              <InspectorPanel
                tab={inspectorTab}
                onTabChange={setInspectorTab}
                onClose={() => setTabletInspectorOpen(false)}
                analysis={analysis}
                readerBook={readerBook}
                chapter={chapter}
                selectedCharacter={selectedCharacter}
                selectedRelation={selectedRelation}
                visibleEvidence={visibleEvidence}
                onSelectEntity={(next) => {
                  setSelection(next);
                  setInspectorTab("details");
                }}
                onJumpChapter={(target) => {
                  jumpToChapterAndRead(target);
                  setTabletInspectorOpen(false);
                }}
                question={question}
                onQuestionChange={setQuestion}
                messages={messages}
                onAskAssistant={askAssistant}
                className="border-l-0"
              />
            </div>
          </div>
        )}
      </div>

      {/* 手机端底部三标签切换栏 */}
      <nav
        aria-label="移动端工作台切换"
        className="flex md:hidden h-13 shrink-0 items-center justify-around border-t border-line bg-surface px-2"
      >
        {(
          [
            ["reader", "正文阅读", BookOpen],
            ["analysis", "图谱与线索", Users],
            ["inspector", "详情与助手", MessageSquareText],
          ] as const
        ).map(([pane, label, Icon]) => {
          const active = mobilePane === pane;
          return (
            <button
              key={pane}
              type="button"
              onClick={() => setMobilePane(pane)}
              className={cn(
                "flex flex-1 flex-col items-center justify-center gap-0.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                active ? "text-teal-archive font-semibold" : "text-ink-muted",
              )}
            >
              <Icon size={17} />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* 防剧透二次确认弹窗 */}
      <Dialog
        open={Boolean(spoilerPrompt)}
        onClose={() => setSpoilerPrompt(null)}
        title={
          spoilerPrompt?.kind === "truth"
            ? "确认进入真相模式？"
            : "确认查看后续章节信息？"
        }
        description={
          spoilerPrompt?.kind === "truth"
            ? "真相模式会显示全书身份、动机和案件结论。"
            : `你的阅读进度目前停留在第 ${readerChapterNumber} 章，确定查看第 ${spoilerPrompt?.targetChapter ?? chapter} 章的档案信息吗？`
        }
      >
        <div className="px-5 py-4">
          <div className="flex items-start gap-2.5 rounded-xl border border-crimson/25 bg-crimson-soft/65 p-3 text-xs text-crimson">
            <ShieldAlert size={16} className="mt-0.5 shrink-0" />
            <span>
              你可以随时点击顶部“退出真相”或拖回进度滑块，恢复按当前阅读章节显示。
            </span>
          </div>
          <div className="mt-5 flex items-center justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setSpoilerPrompt(null)}
            >
              取消
            </Button>
            <Button variant="danger" size="sm" onClick={confirmSpoilerPrompt}>
              确认查看
            </Button>
          </div>
        </div>
      </Dialog>
    </main>
  );
}
