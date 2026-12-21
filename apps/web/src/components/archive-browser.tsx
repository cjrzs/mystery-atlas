"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BookMarked,
  BookOpen,
  BookOpenText,
  BookUp,
  Filter,
  FolderLock,
  LogIn,
  RotateCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import {
  PrivateBookCard,
  privateItemHref,
} from "@/components/archive/private-book-card";
import { PublicWorkCard } from "@/components/archive/work-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState, Skeleton } from "@/components/ui/empty-state";
import { useToast } from "@/components/ui/toast";
import {
  ApiError,
  apiRequest,
  type ArchiveWork,
  type LibraryItem,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { archiveWorks as demoWorks } from "@/lib/demo-data";

type Scope = "public" | "private";
type PrivateLibraryState = {
  userId: string;
  items: LibraryItem[];
  loading: boolean;
  error: string;
};

const emptyPrivateItems: LibraryItem[] = [];

const fallbackWorks: ArchiveWork[] = demoWorks.map((work) => ({
  id: null,
  slug: work.slug,
  title: work.title,
  author: work.author,
  region: work.region,
  year: Number(work.year),
  tags: work.tags,
  cases: work.cases,
  people: work.people,
  clues: work.clues,
  analysis_progress: work.progress,
  status: work.progress === 100 ? "可用" : "分析中",
  visibility: "public",
  edition_count: 1,
  unresolved_feedback_count: 0,
  maintainer_name: "演示档案",
  updated_at: null,
}));

export function ArchiveBrowser({
  initialScope = "public",
}: {
  initialScope?: Scope;
}) {
  const { user, loading } = useAuth();
  const toast = useToast();
  const [scope, setScope] = useState<Scope>(initialScope);
  const [query, setQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState("全部");
  const [activePrivateFilter, setActivePrivateFilter] = useState("全部");
  const [publicWorks, setPublicWorks] = useState<ArchiveWork[]>([]);
  const [publicLoading, setPublicLoading] = useState(true);
  const [privateLibrary, setPrivateLibrary] = useState<PrivateLibraryState | null>(null);
  const [publicLoadNote, setPublicLoadNote] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<LibraryItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const activePrivateLibrary =
    user && privateLibrary?.userId === user.id ? privateLibrary : null;
  const privateItems = activePrivateLibrary?.items ?? emptyPrivateItems;
  const privateLoading =
    Boolean(user) && (!activePrivateLibrary || activePrivateLibrary.loading);
  const privateLoadError = activePrivateLibrary?.error ?? "";

  const publicFilters = useMemo(
    () => ["全部", ...new Set(publicWorks.flatMap((work) => work.tags))],
    [publicWorks],
  );
  const privateFilters = useMemo(
    () => ["全部", ...new Set(privateItems.flatMap((item) => item.tags))],
    [privateItems],
  );

  useEffect(() => {
    let active = true;
    apiRequest<ArchiveWork[]>("/works")
      .then((items) => {
        if (!active) return;
        setPublicWorks(items);
        setPublicLoadNote("");
        setPublicLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setPublicWorks(fallbackWorks);
        setPublicLoadNote("公共档案服务暂时不可用，当前显示演示数据");
        setPublicLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const hasPendingPublicAnalysis = useMemo(
    () =>
      publicWorks.some(
        (work) =>
          work.id !== null &&
          (work.analysis_progress < 100 ||
            work.status === "analyzing" ||
            work.status === "draft"),
      ),
    [publicWorks],
  );

  // 仅当存在进行中的公共分析任务或服务处于降级态且页面可见时才低频刷新
  useEffect(() => {
    if (!hasPendingPublicAnalysis && !publicLoadNote) return;
    let active = true;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      apiRequest<ArchiveWork[]>("/works")
        .then((items) => {
          if (!active) return;
          setPublicWorks(items);
          setPublicLoadNote("");
        })
        .catch(() => undefined);
    }, 6000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [hasPendingPublicAnalysis, publicLoadNote]);

  const retryPrivateLibrary = useCallback(async () => {
    if (!user) return;
    setPrivateLibrary((current) => ({
      userId: user.id,
      items: current?.userId === user.id ? current.items : [],
      loading: true,
      error: "",
    }));
    try {
      const items = await apiRequest<LibraryItem[]>("/library");
      setPrivateLibrary({ userId: user.id, items, loading: false, error: "" });
    } catch (caught) {
      const error =
        caught instanceof ApiError && caught.status === 401
          ? ""
          : "私人档案暂时无法读取";
      setPrivateLibrary({ userId: user.id, items: [], loading: false, error });
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    apiRequest<LibraryItem[]>("/library")
      .then((items) => {
        if (active) {
          setPrivateLibrary({ userId: user.id, items, loading: false, error: "" });
        }
      })
      .catch((caught) => {
        if (!active) return;
        const error =
          caught instanceof ApiError && caught.status === 401
            ? ""
            : "私人档案暂时无法读取";
        setPrivateLibrary({ userId: user.id, items: [], loading: false, error });
      });
    return () => {
      active = false;
    };
  }, [user]);

  const hasPendingPrivateAnalysis = useMemo(
    () => privateItems.some((item) => item.analysis_progress < 100),
    [privateItems],
  );

  useEffect(() => {
    if (!user || !hasPendingPrivateAnalysis) return;
    let active = true;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      apiRequest<LibraryItem[]>("/library")
        .then((items) => {
          if (active) {
            setPrivateLibrary({
              userId: user.id,
              items,
              loading: false,
              error: "",
            });
          }
        })
        .catch(() => undefined);
    }, 6000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [hasPendingPrivateAnalysis, user]);

  const confirmDelete = async () => {
    if (!deleteTarget || !user) return;
    setDeleting(true);
    try {
      await apiRequest<void>(`/library/${deleteTarget.id}`, {
        method: "DELETE",
      });
      setPrivateLibrary((current) =>
        current && current.userId === user.id
          ? {
              ...current,
              items: current.items.filter((entry) => entry.id !== deleteTarget.id),
            }
          : current,
      );
      toast.push(
        deleteTarget.kind === "private_upload"
          ? `已删除私密书籍《${deleteTarget.title}》`
          : `已移出《${deleteTarget.title}》的阅读记录`,
        "success",
      );
      setDeleteTarget(null);
    } catch (caught) {
      toast.push(
        caught instanceof ApiError ? caught.message : "删除失败，请稍后重试",
        "error",
      );
    } finally {
      setDeleting(false);
    }
  };

  const works = useMemo(
    () =>
      publicWorks.filter((work) => {
        const text = `${work.title}${work.author}${work.tags.join("")}`.toLowerCase();
        return (
          text.includes(query.trim().toLowerCase()) &&
          (activeFilter === "全部" || work.tags.includes(activeFilter))
        );
      }),
    [activeFilter, publicWorks, query],
  );

  const personal = useMemo(
    () =>
      privateItems.filter(
        (item) =>
          `${item.title}${item.author}${item.tags.join("")}`
            .toLowerCase()
            .includes(query.trim().toLowerCase()) &&
          (activePrivateFilter === "全部" ||
            item.tags.includes(activePrivateFilter)),
      ),
    [activePrivateFilter, privateItems, query],
  );

  const latestReading = useMemo(() => {
    if (privateItems.length === 0) return null;
    return [...privateItems].sort(
      (a, b) =>
        new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
    )[0];
  }, [privateItems]);

  const totalClues = useMemo(
    () => publicWorks.reduce((sum, item) => sum + item.clues, 0),
    [publicWorks],
  );

  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      {/* 档案馆卷首抬头 */}
      <section className="relative overflow-hidden rounded-2xl border border-line bg-surface px-5 py-6 sm:px-8 sm:py-7 shadow-2xs">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-teal-soft/45 blur-2xl"
        />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.2em] text-teal-archive font-semibold">
              <span>Mystery Archive</span>
            </div>
            <h1 className="mt-2 font-serif text-2xl sm:text-3xl font-bold tracking-tight text-ink">
              档案库
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              阅读原文，同时追踪人物、案件、关系与线索。
            </p>
          </div>

          <div
            className="grid grid-cols-3 gap-2.5 sm:gap-3 lg:min-w-80"
            aria-label="档案统计"
          >
            <div className="rounded-xl border border-line bg-paper/70 px-3.5 py-2.5">
              <div className="font-mono text-xl font-bold tabular-nums text-ink">
                {publicLoading ? "—" : publicWorks.length}
              </div>
              <div className="mt-0.5 text-[11px] text-ink-muted">公共卷宗</div>
            </div>
            <div className="rounded-xl border border-line bg-paper/70 px-3.5 py-2.5">
              <div className="font-mono text-xl font-bold tabular-nums text-ink">
                {user ? privateItems.length : "—"}
              </div>
              <div className="mt-0.5 text-[11px] text-ink-muted">私人书架</div>
            </div>
            <div className="rounded-xl border border-line bg-paper/70 px-3.5 py-2.5">
              <div className="font-mono text-xl font-bold tabular-nums text-teal-archive">
                {publicLoading ? "—" : totalClues}
              </div>
              <div className="mt-0.5 text-[11px] text-ink-muted">线索条目</div>
            </div>
          </div>
        </div>
      </section>

      {/* 工具与筛选栏 */}
      <section className="mt-5 space-y-3" aria-label="档案筛选">
        <div className="archive-toolbar-row flex flex-col gap-3 md:flex-row md:items-center">
          <div
            className="inline-flex shrink-0 rounded-xl border border-line bg-paper-muted/75 p-1"
            role="tablist"
            aria-label="档案范围"
          >
            <button
              type="button"
              role="tab"
              aria-selected={scope === "public"}
              onClick={() => setScope("public")}
              className={cn(
                "inline-flex flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer",
                scope === "public"
                  ? "bg-surface text-ink shadow-xs"
                  : "text-ink-muted hover:text-ink",
              )}
            >
              <BookOpenText size={14} className={scope === "public" ? "text-teal-archive" : ""} />
              <span>公共档案</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === "private"}
              onClick={() => setScope("private")}
              className={cn(
                "inline-flex flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer",
                scope === "private"
                  ? "bg-surface text-ink shadow-xs"
                  : "text-ink-muted hover:text-ink",
              )}
            >
              <FolderLock size={14} className={scope === "private" ? "text-amber-archive" : ""} />
              <span>私人档案</span>
              {user && privateItems.length > 0 && (
                <span className="ml-0.5 rounded-full bg-paper-muted px-1.5 py-0.2 font-mono text-[10px] tabular-nums text-ink-muted">
                  {privateItems.length}
                </span>
              )}
            </button>
          </div>

          <label className="archive-search relative flex flex-1 items-center rounded-xl border border-line bg-surface px-3.5 py-2 transition-colors focus-within:border-teal-archive">
            <Search size={16} className="shrink-0 text-ink-subtle" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={
                scope === "public"
                  ? "筛选公共书名、作者或诡计标签…"
                  : "筛选私人书架中的书名、作者或标签…"
              }
              className="ml-2.5 w-full bg-transparent text-sm text-ink placeholder:text-ink-subtle focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="清空筛选词"
                className="rounded p-0.5 text-ink-subtle hover:bg-paper-muted hover:text-ink cursor-pointer"
              >
                <X size={14} />
              </button>
            )}
          </label>

          {user && (
            <Link
              href="/library/import"
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-teal-archive px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-teal-deep"
            >
              <BookUp size={15} />
              <span>上传书籍</span>
            </Link>
          )}
        </div>

        {/* 标签过滤芯片行 */}
        <div
          className="flex items-center gap-2 overflow-x-auto pb-1"
          aria-label={scope === "public" ? "公共档案筛选" : "私人档案筛选"}
        >
          <span className="inline-flex shrink-0 items-center gap-1 text-xs text-ink-subtle">
            <Filter size={13} />
            <span>分类</span>
          </span>
          {(scope === "public" ? publicFilters : privateFilters).map((filter) => {
            const active =
              scope === "public"
                ? filter === activeFilter
                : filter === activePrivateFilter;
            return (
              <button
                key={filter}
                type="button"
                onClick={() =>
                  scope === "public"
                    ? setActiveFilter(filter)
                    : setActivePrivateFilter(filter)
                }
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer",
                  active
                    ? "border-ink bg-ink text-paper"
                    : "border-line bg-surface text-ink-muted hover:border-line-strong hover:text-ink",
                )}
              >
                {filter}
              </button>
            );
          })}
        </div>

        {scope === "public" && publicLoadNote && (
          <div className="flex items-center gap-2 rounded-xl border border-amber-archive/30 bg-amber-soft/75 px-3.5 py-2 text-xs text-amber-archive">
            <AlertTriangle size={14} className="shrink-0" />
            <span>{publicLoadNote}</span>
          </div>
        )}
      </section>

      {/* 内容主体 */}
      <section className="mt-5">
        {scope === "public" ? (
          publicLoading ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-line bg-surface p-5 space-y-3"
                >
                  <div className="flex gap-3">
                    <Skeleton className="h-12 w-10 shrink-0" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-5 w-3/4" />
                      <Skeleton className="h-3.5 w-1/2" />
                    </div>
                  </div>
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-3 w-full" />
                </div>
              ))}
            </div>
          ) : works.length === 0 ? (
            <EmptyState
              icon={<BookOpenText size={20} />}
              title="没有找到匹配的公共档案"
              description="尝试清空搜索关键词或切换全部分类；你也可以上传一本新推理小说建立首份档案。"
              action={
                query || activeFilter !== "全部" ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setQuery("");
                      setActiveFilter("全部");
                    }}
                  >
                    重置筛选条件
                  </Button>
                ) : user ? (
                  <Link href="/library/import">
                    <Button variant="primary" size="sm">
                      <BookUp size={14} />
                      <span>上传书籍</span>
                    </Button>
                  </Link>
                ) : null
              }
            />
          ) : (
            <div
              className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3"
              aria-label="公共作品列表"
            >
              {works.map((work, index) => (
                <PublicWorkCard key={work.slug} work={work} index={index} />
              ))}
            </div>
          )
        ) : loading || privateLoading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="rounded-xl border border-line bg-surface p-5 space-y-3"
              >
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-12 w-full" />
              </div>
            ))}
          </div>
        ) : !user ? (
          <EmptyState
            icon={<LogIn size={20} />}
            title="登录后查看私人档案"
            description="保存阅读进度、个人批注和自己上传的书籍。"
            action={
              <Link href="/login?next=/?scope=private">
                <Button variant="primary">
                  <LogIn size={15} />
                  <span>登录或创建账户</span>
                </Button>
              </Link>
            }
          />
        ) : privateLoadError ? (
          <EmptyState
            icon={<BookMarked size={20} />}
            title={privateLoadError}
            description="这不会影响公共档案的正常阅读，你可以点击下方按钮重新拉取私人书架。"
            action={
              <Button variant="secondary" onClick={() => void retryPrivateLibrary()}>
                <RotateCw size={14} />
                <span>重新读取</span>
              </Button>
            }
          />
        ) : (
          <div className="space-y-5" aria-label="私人档案列表">
            {/* 最近继续阅读高亮横幅 */}
            {latestReading && !query && activePrivateFilter === "全部" && (
              <div className="flex flex-col gap-4 rounded-2xl border border-teal-archive/25 bg-gradient-to-r from-teal-soft/55 via-surface to-surface p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-teal-archive">
                    <Sparkles size={13} />
                    <span>最近阅读 · 继续追查</span>
                  </div>
                  <h2 className="mt-1 font-serif text-lg sm:text-xl font-bold text-ink truncate">
                    {latestReading.title}
                  </h2>
                  <p className="mt-1 text-xs text-ink-muted">
                    {latestReading.author || "作者待识别"} · 当前停留在第{" "}
                    <strong className="font-mono text-ink">
                      {latestReading.current_chapter}
                    </strong>{" "}
                    章（已完成{" "}
                    <strong className="font-mono text-teal-archive">
                      {Math.round(latestReading.progress * 100)}%
                    </strong>
                    ）
                  </p>
                </div>
                <Link
                  href={privateItemHref(latestReading)}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-teal-archive px-4 text-xs font-semibold text-white shadow-xs hover:bg-teal-deep transition-colors"
                >
                  <BookOpen size={15} />
                  <span>回到工作台继续阅读</span>
                  <ArrowRight size={14} />
                </Link>
              </div>
            )}

            {personal.length === 0 ? (
              privateItems.length > 0 ? (
                <EmptyState
                  icon={<Filter size={20} />}
                  title="没有符合当前筛选条件的私人档案"
                  description="切换为“全部”标签或清空搜索词即可查看完整私人书架。"
                  action={
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setQuery("");
                        setActivePrivateFilter("全部");
                      }}
                    >
                      显示全部私人书籍
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  icon={<FolderLock size={20} />}
                  title="你的私人档案室还是空的"
                  description="去公共档案打开任意作品阅读，或直接上传一本 EPUB / TXT / PDF 建立私密档案。"
                  action={
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <Link href="/library/import">
                        <Button variant="primary" size="sm">
                          <BookUp size={14} />
                          <span>上传第一本书</span>
                        </Button>
                      </Link>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setScope("public")}
                      >
                        浏览公共档案
                      </Button>
                    </div>
                  }
                />
              )
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {personal.map((item) => (
                  <PrivateBookCard
                    key={item.id}
                    item={item}
                    onRequestDelete={setDeleteTarget}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 删除私人记录/私密上传二次确认弹窗 */}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        title={
          deleteTarget?.kind === "private_upload"
            ? "确认删除私密书籍？"
            : "确认移出私人阅读记录？"
        }
        description={
          deleteTarget?.kind === "private_upload"
            ? "删除私密上传将同步清除该书的正文文件、个人阅读进度和所有 AI 派生分析数据，且无法恢复。"
            : "移出后只会清除你的个人阅读进度与书架记录，不会影响公共档案库中的共享作品。"
        }
      >
        <div className="px-5 py-4">
          {deleteTarget && (
            <div className="flex items-center justify-between rounded-lg border border-line bg-paper px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="truncate font-serif text-sm font-bold text-ink">
                  {deleteTarget.title}
                </div>
                <div className="truncate text-xs text-ink-muted">
                  {deleteTarget.author || "作者待识别"}
                </div>
              </div>
              <Badge tone={deleteTarget.kind === "private_upload" ? "crimson" : "neutral"}>
                {deleteTarget.kind === "private_upload" ? "私密上传" : "阅读记录"}
              </Badge>
            </div>
          )}

          <div className="mt-5 flex items-center justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
            >
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={deleting}
              onClick={() => void confirmDelete()}
            >
              {deleting ? "正在删除…" : "确认删除"}
            </Button>
          </div>
        </div>
      </Dialog>
    </main>
  );
}
