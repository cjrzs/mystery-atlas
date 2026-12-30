"use client";

import {
  type CSSProperties,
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
import { fmt, changed } from "./point-balance";
import { useAuth } from "@/components/auth-provider";
import {
  CharacterGraph,
  type CharacterGraphHandle,
} from "@/components/character-graph";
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
import { useBookAssistant } from "@/components/workbench/use-book-assistant";
import type { Citation } from "@/lib/book-assistant";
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

export function Workbench(props: { slug?: string; libraryItemId?: string }) {
  const { user, loading } = useAuth();
  if (loading) return <main className="grid h-dvh place-items-center text-sm text-ink-muted">正在恢复阅读进度…</main>;
  return <ReaderWorkbench key={JSON.stringify([user?.id, props.slug, props.libraryItemId])} {...props} />;
}

function ReaderWorkbench({
  slug,
  libraryItemId,
}: {
  slug?: string;
  libraryItemId?: string;
}) {
  const { user } = useAuth();
  const { open: openSearch, setWorkbenchItems } = useCommandPalette();
  const toast = useToast();
  const notify = toast.push;

  const [readerOpen, setReaderOpen] = useState(true);
  const [readerFocused, setReaderFocused] = useState(false);
  const [readerSettingsOpen, setReaderSettingsOpen] = useState(false);
  const [readerTocOpen, setReaderTocOpen] = useState(false);
  const [readerPreferences, setReaderPreferences] =
    useState<ReaderPreferences>(defaultReaderPreferences);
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
  const [truthGrant, setTruthGrant] = useState("");
  const truthMode = Boolean(truthGrant);
  const [confirming, setConfirming] = useState(false);
  const confirmation = useRef<AbortController | null>(null);
  useEffect(() => () => confirmation.current?.abort(), []);
  const [spoilerPrompt, setSpoilerPrompt] = useState<SpoilerPrompt>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [visibleKinds, setVisibleKinds] = useState<Set<string>>(new Set());
  const [citation, setCitation] = useState<Citation | null>(null);
  const [confirmedChapter, setConfirmedChapter] = useState(0);
  const [progressSync, setProgressSync] = useState<Promise<boolean> | null>(null);
  const progressQueue = useRef(Promise.resolve(true));
  const [readerBook, setReaderBook] = useState<ReaderBook | null>(null);
  const [readerChapter, setReaderChapter] = useState<ReaderChapter | null>(null);
  const [readerState, setReaderState] = useState<LoadState>("loading");
  const [readerError, setReaderError] = useState("");
  const [readerChapterNumber, setReaderChapterNumber] = useState(1);
  const [libraryRecordId, setLibraryRecordId] = useState<string | null>(
    libraryItemId ?? null,
  );
  const [loadedAnalysis, setAnalysis] = useState<WorkbenchAnalysis | null>(null);
  const analysis = loadedAnalysis && loadedAnalysis.through_chapter <= chapter ? loadedAnalysis : null;
  const [analysisState, setAnalysisState] = useState<LoadState>("loading");
  const [analysisError, setAnalysisError] = useState("");
  const [analysisRefresh, setAnalysisRefresh] = useState(0);
  const [identityPrompt, setIdentityPrompt] = useState<string | null>(null);
  const [identitySubmitting, setIdentitySubmitting] = useState(false);
  const pendingIdentity = useRef<string | null>(null);
  const [retryQuote,setRetryQuote]=useState<{id:string;model_source:"platform"|"personal";quoted_points:number;available:number}|null>(null);
  const [retryingAnalysis, setRetryingAnalysis] = useState(false);

  const analysisWorkId = useRef<string | null>(null);
  const workbenchGridRef = useRef<HTMLDivElement | null>(null);
  const readerPanelRef = useRef<HTMLElement | null>(null);
  const readingOffset = useRef<number | null>(null);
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
  }, [currentPreferencesOwner, readerPreferences, readerPreferencesOwner, user]);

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
        let startingChapter = normalizedBook.current_chapter ?? 1;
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
        const stateKey = JSON.stringify(["reader-view", user?.id, normalizedBook.edition_id, normalizedBook.structure_version]);
        let saved;
        try {
          saved = JSON.parse(sessionStorage.getItem(stateKey) ?? "null");
        } catch {
          saved = null;
        }
        if (!user && Number.isInteger(saved?.position) && saved.position > 0) {
          startingChapter = saved.position;
        }
        const maxChapter = Math.max(normalizedBook.chapters.length, 1);
        const boundedChapter = Math.max(
          1,
          Math.min(startingChapter, maxChapter),
        );
        setReaderBook(normalizedBook);
        setReaderChapterNumber(boundedChapter);
        const cutoff = saved?.position === boundedChapter && Number.isInteger(saved?.cutoff)
          ? Math.max(1, Math.min(saved.cutoff, boundedChapter)) : boundedChapter;
        setChapter(cutoff);
        if (saved?.assistant) {
          setInspectorTab("assistant");
          setMobilePane("inspector");
          setTabletInspectorOpen(window.matchMedia("(min-width: 768px) and (max-width: 1279px)").matches);
        }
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

  useEffect(() => {
    if (!readerBook) return;
    const key = JSON.stringify(["reader-view", user?.id, readerBook.edition_id, readerBook.structure_version]);
    try {
      sessionStorage.setItem(key, JSON.stringify({
        position: readerChapterNumber,
        cutoff: Math.min(chapter, readerChapterNumber),
        assistant: inspectorTab === "assistant" && !readerFocused && (
          window.innerWidth >= 1280 ? inspectorOpen : window.innerWidth >= 768 ? tabletInspectorOpen : mobilePane === "inspector"
        ),
      }));
    } catch {
      // Storage may be disabled. The server still owns all chat records.
    }
  }, [user?.id, readerBook, readerChapterNumber, chapter, inspectorTab, readerFocused, inspectorOpen, tabletInspectorOpen, mobilePane]);

  const displayedChapter = citation?.chapter ?? readerChapterNumber;

  const toggleReaderFocus = useCallback(() => {
    setReaderOpen(true);
    setMobilePane("reader");
    setReaderTocOpen(false);
    setReaderSettingsOpen(false);
    setReaderFocused((prev) => !prev);
  }, []);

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

      const params = libraryItemId
        ? ""
        : `?edition_id=${encodeURIComponent(readerBook.edition_id)}&assistant_scope=true`;
      const request = apiRequest<ReaderChapter>(
        `${readerPath}/chapters/${chapterNumber}${params}`,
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
      const key = cacheKey(displayedChapter);
      const cached = readerChapterCache.current.get(key);
      setReaderError("");
      if (cached) {
        setReaderChapter(cached);
        setReaderState("ready");
      } else {
        setReaderChapter(null);
        setReaderState("loading");
        try {
          const loadedChapter = await fetchReaderChapter(displayedChapter);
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
        displayedChapter - 1,
        displayedChapter + 1,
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
  }, [readerBook, displayedChapter, readerPath, libraryItemId]);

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
        const wasRefreshing = !!payload.job_id && pendingIdentity.current === payload.job_id;
        if (payload.identity_status === "running") {
          pendingIdentity.current = payload.job_id;
        } else if (wasRefreshing) {
          pendingIdentity.current = null;
          if (payload.identity_status === "completed") {
            notify("人物身份已整理，图谱已按当前章节更新", "success");
          } else if (payload.identity_status === "failed") {
            notify("人物整理失败，原分析已保留", "error");
          }
        }
        if (analysisWorkId.current !== payload.work_id || (wasRefreshing && payload.identity_status === "completed")) {
          analysisWorkId.current = payload.work_id;
          setVisibleKinds(
            new Set(payload.graph.edges.map((item) => item.kind)),
          );
        }
        setSelection((current) => {
          const stillExists =
            current?.type === "node"
              ? payload.graph.nodes.some((item) => item.id === current.id)
              : payload.graph.edges.some((item) => item.id === current?.id);
          if (current && stillExists) return current;
          const firstNode = payload.graph.nodes[0];
          return firstNode ? { type: "node", id: firstNode.id } : null;
        });
        setAnalysis(payload);
        setAnalysisState("ready");
        setAnalysisError("");
        if (payload.status === "queued" || payload.status === "running" || payload.identity_status === "running") {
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
  }, [analysisRefresh, chapter, libraryItemId, notify, readerBook, slug]);

  const readerMaxChapter = Math.max(readerBook?.chapters.length ?? 0, 1);
  const readerBlocks = readerChapter
    ? normalizedReaderBlocks(readerChapter.blocks, readerChapter.text)
    : [];

  useEffect(() => {
    readerCopyRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [displayedChapter]);

  useEffect(() => {
    if (!citation && readerChapter?.number === displayedChapter && readingOffset.current !== null) {
      readerCopyRef.current?.scrollTo({ top: readingOffset.current, behavior: "instant" });
      readingOffset.current = null;
    }
    if (!citation || readerChapter?.number !== citation.chapter) return;
    const element = readerCopyRef.current?.querySelector<HTMLElement>(
      `[data-reader-block="${citation.block}"]`,
    );
    if (!element || !element.textContent?.includes(citation.text)) {
      notify("原文位置已变化，请重新提问", "info");
      return;
    }
    element.classList.add("assistant-citation");
    element.scrollIntoView({ block: "center" });
    return () => element.classList.remove("assistant-citation");
  }, [citation, displayedChapter, readerChapter, notify]);

  const moveReader = useCallback(
    (next: number) => {
      const bounded = Math.max(1, Math.min(readerMaxChapter, next));
      readingOffset.current = null;
      setCitation(null);
      setReaderChapterNumber(bounded);
      if (!truthMode) {
        setConfirmedChapter(0);
        setChapter(bounded);
      }
      if (libraryRecordId) {
        const sync = progressQueue.current.then(() => apiRequest(`/library/${libraryRecordId}/progress`, {
          method: "PATCH",
          body: JSON.stringify({
            current_chapter: bounded,
            progress: bounded / readerMaxChapter,
          }),
        }).then(() => true, () => false));
        progressQueue.current = sync;
        setProgressSync(sync);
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
          subtitle: [node.role || "人物", ...(analysis?.person_aliases?.[node.id] ?? []), `第 ${node.first_chapter} 章首次出场`].join(" · "),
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
        subtitle:
          ch.structural_path.slice(0, -1).join(" › ") || "跳转本章正文",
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
    if (truthMode && nextChapter === readerMaxChapter) return;
    if (truthMode) {
      setTruthGrant("");
      setConfirmedChapter(0);
      setCitation(null);
      setChapter(readerChapterNumber);
    }
    if (nextChapter > readerChapterNumber) {
      setSpoilerPrompt({ kind: "chapter", targetChapter: nextChapter });
      return;
    }
    setCitation(null);
    setChapter(nextChapter);
  };

  const handleToggleTruthMode = () => {
    if (!truthMode) {
      setSpoilerPrompt({ kind: "truth" });
    } else {
      setCitation(null);
      setConfirmedChapter(0);
      setTruthGrant("");
      setChapter(readerChapterNumber);
      toast.push("已退出真相模式，恢复按当前章节显示", "info");
    }
  };

  const cancelSpoilerPrompt = () => {
    confirmation.current?.abort();
    confirmation.current = null;
    setConfirming(false);
    setSpoilerPrompt(null);
  };

  const confirmSpoilerPrompt = async () => {
    if (!spoilerPrompt || !readerBook || confirmation.current) return;
    if (spoilerPrompt.kind === "chapter") {
      setCitation(null);
      setConfirmedChapter(spoilerPrompt.targetChapter);
      setChapter(spoilerPrompt.targetChapter);
      setSpoilerPrompt(null);
      return;
    }
    const controller = new AbortController();
    confirmation.current = controller;
    setConfirming(true);
    try {
      const result = await apiRequest<{ grant: string }>("/assistant/confirm", {
        method: "POST", signal: controller.signal,
        body: JSON.stringify({
          edition_id: readerBook.edition_id, slug: readerBook.work_slug,
          item_id: user ? libraryRecordId : null,
          through_chapter: readerMaxChapter, truth_mode: true,
        }),
      });
      if (controller.signal.aborted) return;
      if (!result.grant) throw new Error("未取得全书阅读凭证");
      setCitation(null);
      setConfirmedChapter(0);
      setTruthGrant(result.grant);
      setChapter(readerMaxChapter);
      setSpoilerPrompt(null);
      toast.push("已进入全书真相模式", "info");
    } catch (error) {
      if (!controller.signal.aborted) toast.push(error instanceof Error ? error.message : "确认失败，请重试", "error");
    } finally {
      if (confirmation.current === controller) {
        confirmation.current = null;
        setConfirming(false);
      }
    }
  };

  const chapterGrant = useCallback(() =>
    readerChapterCache.current.get(`${readerBook?.edition_id}:${readerChapterNumber}`)?.assistant_grant,
    [readerBook?.edition_id, readerChapterNumber],
  );
  const assistant = useBookAssistant({
    enabled: inspectorTab === "assistant",
    book: readerBook,
    itemId: libraryRecordId,
    userId: user?.id,
    ceiling: chapter,
    grant: chapterGrant,
    truthGrant,
    confirmed: chapter > readerChapterNumber && chapter <= confirmedChapter,
    progress: progressSync,
    ready: !!readerBook && readerChapter?.number === displayedChapter,
    onCite: (source) => {
      if (source.chapter > chapter) return;
      if (!citation) readingOffset.current = readerCopyRef.current?.scrollTop ?? 0;
      setCitation({ ...source });
      setReaderOpen(true);
      setReaderTocOpen(false);
      setReaderSettingsOpen(false);
      setTabletInspectorOpen(false);
      setMobilePane("reader");
    },
  });

  const refreshIdentities = async () => {
    if (!identityPrompt || identityPrompt !== analysis?.job_id || identitySubmitting) return;
    setIdentitySubmitting(true);
    try {
      await apiRequest(`/analysis-jobs/${identityPrompt}/refresh-identities`, { method: "POST" });
      pendingIdentity.current = identityPrompt;
      setIdentityPrompt(null);
      setAnalysisRefresh((value) => value + 1);
    } catch (error) {
      notify(error instanceof Error ? error.message : "人物整理启动失败", "error");
    } finally {
      setIdentitySubmitting(false);
    }
  };

  const retryAnalysis = async (confirmed=false) => {
    if (!analysis?.job_id || !analysis.can_manage_retry) return;
    setRetryingAnalysis(true);
    try {
      if (!confirmed || retryQuote?.id!==analysis.job_id) {
        const quote=await apiRequest<NonNullable<typeof retryQuote>>(`/analysis-jobs/${analysis.job_id}/quote`);
        setRetryQuote({...quote,id:analysis.job_id});
        return;
      }
      await apiRequest(`/analysis-jobs/${analysis.job_id}/retry`, {
        method:"POST",body:JSON.stringify({quoted_points:retryQuote.quoted_points,model_source:retryQuote.model_source})
      });
      changed();
      setRetryQuote(null);
      setAnalysisRefresh((current) => current + 1);
      toast.push("已重新启动结构化分析任务", "success");
    } catch (caught) {
      setRetryQuote(null);
      notify(caught instanceof Error ? caught.message : "无法重新启动分析任务","error");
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
      {!readerFocused && <WorkbenchTopbar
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
      />}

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
            readerChapter={readerChapter?.number === displayedChapter ? readerChapter : undefined}
            readerBlocks={readerBlocks}
            readerState={readerState}
            readerError={readerError}
            readerChapterNumber={displayedChapter}
            onReturnFromCitation={citation ? () => setCitation(null) : undefined}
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
            onToggleFocus={toggleReaderFocus}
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
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
              updateReaderPanelRatio(event.clientX);
            }}
            onPointerUp={finishReaderResize}
            className="reader-resize-handle group relative z-10 flex items-center justify-center bg-paper transition-colors"
          >
            <span className="h-9 w-[5px] rounded-full bg-ink/[0.14] transition-[background-color,height] duration-300 ease-spring group-hover:h-14 group-hover:bg-teal-archive group-active:bg-teal-archive group-focus-visible:bg-teal-archive" />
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
            <div className="flex h-12 shrink-0 items-center gap-2 bg-paper px-3">
              {!readerOpen && (
                <button
                  type="button"
                  onClick={() => setReaderOpen(true)}
                  title="展开阅读器"
                  aria-label="展开阅读器"
                  className="hidden md:flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-ink/[0.06] hover:text-ink cursor-pointer"
                >
                  <BookOpen size={15} />
                </button>
              )}

              <nav
                aria-label="分析视图"
                className="flex items-center gap-0.5 overflow-x-auto rounded-[10px] bg-ink/[0.06] p-[3px]"
              >
                {(
                  [
                    ["graph", "人物图谱", Users],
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
                      "inline-flex shrink-0 items-center gap-1.5 rounded-[7px] px-3 py-1 text-[12px] font-medium transition-[background-color,color,box-shadow] duration-200 cursor-pointer",
                      mainView === view
                        ? "bg-surface text-ink shadow-[0_0_0_0.5px_rgb(0_0_0/0.04),0_3px_8px_rgb(0_0_0/0.1),0_1px_1px_rgb(0_0_0/0.04)] dark:bg-paper-muted [&_svg]:text-teal-archive"
                        : "text-ink-muted hover:text-ink",
                    )}
                  >
                    <Icon size={14} />
                    <span>{label}</span>
                  </button>
                ))}
              </nav>

              <div className="flex-1" />

              {mainView === "graph" && analysis?.can_refresh_identities && analysis.job_id && (
                <Button
                  size="xs"
                  className="shrink-0 max-sm:px-2"
                  disabled={identitySubmitting || analysis.identity_status === "running"}
                  title="整理人物身份"
                  aria-label={analysis.identity_status === "running" ? "正在整理人物身份" : "整理人物身份"}
                  onClick={() => setIdentityPrompt(analysis.job_id)}
                >
                  <Users size={13} className={analysis.identity_status === "running" ? "animate-pulse" : ""} />
                  <span className="hidden sm:inline" aria-live="polite">
                    {analysis.identity_status === "running" ? "整理中…" : "整理人物身份"}
                  </span>
                </Button>
              )}

              {mainView === "graph" && (
                <button
                  type="button"
                  onClick={() => graphHandleRef.current?.focusSelected()}
                  title="聚焦当前人物"
                  aria-label="聚焦当前人物"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-ink/[0.06] hover:text-ink cursor-pointer"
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
                className="hidden md:flex xl:hidden h-8 items-center gap-1.5 rounded-full bg-ink/[0.06] px-3 text-[12px] font-medium text-ink transition-colors hover:bg-ink/[0.1] cursor-pointer"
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
                  className="hidden xl:flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-ink/[0.06] hover:text-ink cursor-pointer"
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
                {analysis?.can_refresh_identities && analysis.identity_status === "failed" && (
                  <p role="status" className="px-3.5 pb-2 text-xs text-crimson">
                    人物整理失败，原分析已保留。请稍后重试。
                  </p>
                )}
                {/* 图谱筛选与图例条 */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 pb-2.5 pt-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-subtle">
                      <Filter size={12} />
                      <span>关系筛选</span>
                    </span>
                    {relationKindGroups.map(({ category, kinds }) => {
                      const active = kinds.every((kind) => visibleKinds.has(kind));
                      return (
                        <button
                          key={category}
                          type="button"
                          onClick={() => toggleRelationKinds(kinds)}
                          className={cn(
                            "rounded-full px-2.5 py-1 text-[11px] font-medium transition-[background-color,color,transform] duration-200 active:scale-95 cursor-pointer",
                            active
                              ? "bg-teal-archive text-white"
                              : "bg-ink/[0.05] text-ink-muted hover:bg-ink/[0.09] hover:text-ink",
                          )}
                        >
                          {relationKindName(category)}
                        </button>
                      );
                    })}
                  </div>

                  <div className="hidden sm:flex items-center gap-3 text-[11px] text-ink-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-0.5 w-4 rounded-full bg-ink-muted" />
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

                {analysis && analysis.graph.nodes.length > 0 ? (
                  <CharacterGraph
                    ref={graphHandleRef}
                    nodes={analysis.graph.nodes}
                    edges={analysis.graph.edges}
                    chapter={chapter}
                    visibleKinds={visibleKinds}
                    selectedId={selection?.id ?? null}
                    onSelect={handleGraphSelect}
                    onClearSelection={() => setSelection(null)}
                  />
                ) : (
                  <div className="flex flex-1 items-center justify-center p-6">
                    <EmptyState
                      icon={<Users size={20} />}
                      title="暂无人物关系图谱"
                      description={analysisEmptyDetail(analysis)}
                    />
                  </div>
                )}
              </div>
            ) : mainView === "timeline" ? (
              <TimelineView
                items={analysis?.timeline ?? []}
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
            assistant={assistant}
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
            className="fixed inset-0 z-40 hidden md:flex xl:hidden justify-end bg-black/20 p-2 backdrop-blur-[3px] animate-overlay-in"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                setTabletInspectorOpen(false);
              }
            }}
          >
            <div className="relative flex h-full w-96 max-w-[90vw] flex-col overflow-hidden rounded-[22px] material-glass animate-dialog-in">
              <button
                type="button"
                onClick={() => setTabletInspectorOpen(false)}
                aria-label="关闭侧滑详情"
                className="absolute right-2.5 top-2.5 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-ink/[0.06] text-ink-muted transition-colors hover:bg-ink/[0.1] hover:text-ink cursor-pointer"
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
                assistant={assistant}
                className="border-l-0"
              />
            </div>
          </div>
        )}
      </div>

      {/* 手机端底部三标签切换栏 */}
      {!readerFocused && <nav
        aria-label="移动端工作台切换"
        className="flex md:hidden h-14 shrink-0 items-center justify-around px-2 pb-[env(safe-area-inset-bottom)] material-bar shadow-[inset_0_0.5px_0_var(--material-border)]"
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
                "flex flex-1 flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium transition-[color,transform] duration-200 active:scale-90 cursor-pointer",
                active ? "text-teal-archive" : "text-ink-subtle",
              )}
            >
              <Icon size={21} strokeWidth={active ? 2.2 : 1.8} />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>}

      <Dialog open={!!retryQuote && retryQuote.id===analysis?.job_id} onClose={()=>setRetryQuote(null)} title="确认重新分析">
        {retryQuote&&<div className="space-y-4 p-5 text-sm">
          {retryQuote.model_source==="personal"?"本次使用个人密钥，平台扣 0 点，模型费用由服务商收取。":
           <p>可用 {fmt(retryQuote.available)} 点，最多冻结 {fmt(retryQuote.quoted_points)} 点。只结算本轮新增用量，失败全额解冻。</p>}
          {retryQuote.quoted_points>retryQuote.available?
           <a className="block text-teal-archive" href="/points">还差 {fmt(retryQuote.quoted_points-retryQuote.available)} 点，去兑换或配置个人密钥 ›</a>:
           <Button variant="primary" disabled={retryingAnalysis} onClick={()=>void retryAnalysis(true)}>确认重试</Button>}
        </div>}
      </Dialog>

      <Dialog
        open={!!identityPrompt && identityPrompt === analysis?.job_id}
        onClose={() => setIdentityPrompt(null)}
        title="整理这本书的人物身份？"
        description="复用现有章节分析，合并有依据的简称和别名，更新人物关系与线索关联。隐藏身份按阅读进度揭露。"
      >
        <div className="px-5 py-4">
          <p className="text-[13px] leading-relaxed text-ink-muted">
            有疑问的称呼会连同相关描述和引文交给已配置的 AI 复核，使用平台模型时最多扣 30 点，使用个人密钥时平台扣 0 点。整理期间可以继续阅读。
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <Button size="sm" onClick={() => setIdentityPrompt(null)}>取消</Button>
            <Button size="sm" variant="primary" disabled={identitySubmitting} onClick={refreshIdentities}>
              {identitySubmitting ? "正在提交…" : "开始整理"}
            </Button>
          </div>
        </div>
      </Dialog>
      {/* 防剧透二次确认弹窗 */}
      <Dialog
        open={Boolean(spoilerPrompt)}
        onClose={cancelSpoilerPrompt}
        title={
          spoilerPrompt?.kind === "truth"
            ? "确认进入真相模式？"
            : "确认查看后续章节信息？"
        }
        description={
          spoilerPrompt?.kind === "truth"
            ? "助手将使用全书原文和已有的整书分析，揭示人物身份、作案手法和结局。退出后会隐藏真相模式的问答。"
            : `你的阅读进度目前停留在第 ${readerChapterNumber} 章，确定查看第 ${spoilerPrompt?.targetChapter ?? chapter} 章的档案信息吗？`
        }
      >
        <div className="px-5 py-4">
          <div className="flex items-start gap-2.5 rounded-xl bg-crimson/10 p-3 text-[13px] leading-relaxed text-crimson">
            <ShieldAlert size={16} className="mt-0.5 shrink-0" />
            <span>你可以随时点击顶部“退出真相”或拖回进度滑块，恢复按当前阅读章节显示。</span>
          </div>
          <div className="mt-5 flex items-center justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={cancelSpoilerPrompt}
            >
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={confirming}
              onClick={confirmSpoilerPrompt}
            >
              {confirming ? "正在确认…" : "确认查看"}
            </Button>
          </div>
        </div>
      </Dialog>
    </main>
  );
}
