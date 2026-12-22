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
    <main className="relative mx-auto w-full max-w-7xl px-4 pb-16 pt-8 sm:px-6 sm:pt-12">
      <div
        aria-hidden="true"
        className="hero-aurora pointer-events-none absolute inset-x-0 -top-14 -z-0 h-[420px] opacity-90 blur-2xl"
      />
      {/* 档案馆卷首抬头 */}
      <section className="relative">
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl animate-rise">
            <div className="text-[15px] font-semibold text-teal-archive">
              Mystery Archive
            </div>
            <h1 className="mt-1.5 font-display text-[40px] sm:text-[52px] font-semibold leading-[1.05] tracking-[-0.025em] text-ink">
              档案库
            </h1>
            <p className="mt-3 text-[17px] sm:text-[19px] leading-relaxed text-ink-muted">
              阅读原文，同时追踪人物、案件、关系与线索。
            </p>
          </div>

          <dl
            className="grid grid-cols-3 divide-x divide-line rounded-2xl apple-card px-2 py-4 sm:px-3 lg:min-w-[380px] animate-rise [animation-delay:80ms]"
            aria-label="档案统计"
          >
            <HeroStat label="公共卷宗" value={publicLoading ? "—" : publicWorks.length} />
            <HeroStat label="私人书架" value={user ? privateItems.length : "—"} />
            <HeroStat
              label="线索条目"
              value={publicLoading ? "—" : totalClues}
              accent
            />
          </dl>
        </div>
      </section>

      {/* 工具与筛选栏 */}
      <section className="relative mt-10 space-y-4" aria-label="档案筛选">
        <div className="archive-toolbar-row flex flex-col gap-3 md:flex-row md:items-center">
          <div
            className="inline-flex shrink-0 rounded-[11px] bg-ink/[0.06] p-[3px]"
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
                  ? "bg-surface text-ink shadow-[0_0_0_0.5px_rgb(0_0_0/0.04),0_3px_8px_rgb(0_0_0/0.12),0_3px_1px_rgb(0_0_0/0.04)] dark:bg-paper-muted"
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
                  ? "bg-surface text-ink shadow-[0_0_0_0.5px_rgb(0_0_0/0.04),0_3px_8px_rgb(0_0_0/0.12),0_3px_1px_rgb(0_0_0/0.04)] dark:bg-paper-muted"
                  : "text-ink-muted hover:text-ink",
              )}
            >
              <FolderLock size={14} className={scope === "private" ? "text-amber-archive" : ""} />
              <span>私人档案</span>
              {user && privateItems.length > 0 && (
                <span className="ml-0.5 rounded-full bg-ink/[0.08] px-1.5 text-[10px] font-semibold tabular-nums text-ink-muted">
                  {privateItems.length}
                </span>
              )}
            </button>
          </div>

          <label className="archive-search relative flex h-10 flex-1 items-center rounded-[11px] bg-ink/[0.06] px-3 transition-[background-color,box-shadow] duration-200 focus-within:bg-surface focus-within:shadow-[0_0_0_1px_var(--color-teal-archive),0_0_0_4px_color-mix(in_srgb,var(--color-teal-archive)_25%,transparent)]">
            <Search size={16} strokeWidth={2.2} className="shrink-0 text-ink-subtle" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={
                scope === "public"
                  ? "筛选公共书名、作者或诡计标签…"
                  : "筛选私人书架中的书名、作者或标签…"
              }
              className="ml-2 w-full bg-transparent text-[15px] text-ink placeholder:text-ink-subtle focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="清空筛选词"
                className="flex h-5 w-5 items-center justify-center rounded-full bg-ink/[0.2] text-surface transition-colors hover:bg-ink/[0.3] cursor-pointer"
              >
                <X size={11} strokeWidth={3} />
              </button>
            )}
          </label>

          {user && (
            <Link
              href="/library/import"
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full bg-teal-archive px-5 text-sm font-medium text-white shadow-[inset_0_0.5px_0_rgb(255_255_255/0.25),0_1px_2px_rgb(0_0_0/0.12)] transition-[background-color,transform] duration-200 hover:bg-teal-deep active:scale-[0.96]"
            >
              <BookUp size={15} />
              <span>上传书籍</span>
            </Link>
          )}
        </div>

        {/* 标签过滤芯片行 */}
        <div
          className="flex items-center gap-1.5 overflow-x-auto pb-1"
          aria-label={scope === "public" ? "公共档案筛选" : "私人档案筛选"}
        >
          <span className="mr-1 inline-flex shrink-0 items-center gap-1 text-[13px] text-ink-subtle">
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
                  "shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-[background-color,color,transform] duration-200 active:scale-95 cursor-pointer",
                  active
                    ? "bg-ink text-paper"
                    : "bg-ink/[0.05] text-ink hover:bg-ink/[0.09]",
                )}
              >
                {filter}
              </button>
            );
          })}
        </div>

        {scope === "public" && publicLoadNote && (
          <div className="flex items-center gap-2 rounded-xl bg-amber-soft px-3.5 py-2.5 text-[13px] text-amber-archive">
            <AlertTriangle size={14} className="shrink-0" />
            <span>{publicLoadNote}</span>
          </div>
        )}
      </section>

      {/* 内容主体 */}
      <section className="relative mt-6">
        {scope === "public" ? (
          publicLoading ? (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <div
                  key={idx}
                  className="rounded-2xl apple-card p-5 space-y-3"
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
              className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3"
              aria-label="公共作品列表"
            >
              {works.map((work, index) => (
                <PublicWorkCard key={work.slug} work={work} index={index} />
              ))}
            </div>
          )
        ) : loading || privateLoading ? (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="rounded-2xl apple-card p-5 space-y-3"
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
              <div className="relative flex flex-col gap-4 overflow-hidden rounded-3xl apple-card p-6 sm:flex-row sm:items-center sm:justify-between animate-rise">
                <div aria-hidden="true" className="hero-aurora pointer-events-none absolute inset-0 opacity-70" />
                <div className="relative min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-teal-archive">
                    <Sparkles size={13} />
                    <span>最近阅读 · 继续追查</span>
                  </div>
                  <h2 className="mt-1 font-display text-[22px] sm:text-[26px] font-semibold tracking-tight text-ink truncate">
                    {latestReading.title}
                  </h2>
                  <p className="mt-1.5 text-[13px] text-ink-muted">
                    {latestReading.author || "作者待识别"} · 当前停留在第{" "}
                    <strong className="tabular-nums text-ink">
                      {latestReading.current_chapter}
                    </strong>{" "}
                    章（已完成{" "}
                    <strong className="tabular-nums text-teal-archive">
                      {Math.round(latestReading.progress * 100)}%
                    </strong>
                    ）
                  </p>
                </div>
                <Link
                  href={privateItemHref(latestReading)}
                  className="relative inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-full bg-teal-archive px-5 text-sm font-medium text-white shadow-[inset_0_0.5px_0_rgb(255_255_255/0.25),0_1px_2px_rgb(0_0_0/0.12)] transition-[background-color,transform] duration-200 hover:bg-teal-deep active:scale-[0.96]"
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
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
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
            <div className="flex items-center justify-between rounded-xl bg-ink/[0.04] px-3.5 py-3">
              <div className="min-w-0">
                <div className="truncate font-display text-sm font-semibold text-ink">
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

          <div className="mt-5 flex items-center justify-end gap-2 pb-1">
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

function HeroStat({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: number | string;
  accent?: boolean;
}) {
  return (
    <div className="flex flex-col-reverse px-4 text-center">
      <dt className="mt-2 text-[12px] text-ink-muted">{label}</dt>
      <dd
        className={cn(
          "font-display text-[30px] font-semibold leading-none tabular-nums tracking-tight",
          accent ? "text-teal-archive" : "text-ink",
        )}
      >
        {value}
      </dd>
    </div>
  );
}
