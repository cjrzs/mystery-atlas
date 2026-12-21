"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import {
  BookMarked,
  BookOpenText,
  BookUp,
  CornerDownLeft,
  FolderLock,
  MessageSquareText,
  Search,
  Sparkles,
  UserRound,
  Wrench,
  X,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiRequest, type ArchiveWork, type LibraryItem } from "@/lib/api";
import { cn } from "@/lib/cn";

export type WorkbenchSearchItem = {
  id: string;
  group: "chapter" | "person";
  title: string;
  subtitle: string;
  onSelect: () => void;
};

type CommandPaletteContextValue = {
  open: () => void;
  close: () => void;
  setWorkbenchItems: (items: WorkbenchSearchItem[]) => void;
};

const CommandPaletteContext = createContext<CommandPaletteContextValue>({
  open: () => undefined,
  close: () => undefined,
  setWorkbenchItems: () => undefined,
});

export function useCommandPalette() {
  return useContext(CommandPaletteContext);
}

type ResultEntry = {
  id: string;
  section: string;
  title: string;
  subtitle: string;
  icon: ReactNode;
  action: () => void;
};

export function CommandPaletteProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { user } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [works, setWorks] = useState<ArchiveWork[]>([]);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [workbenchItems, setWorkbenchItems] = useState<WorkbenchSearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const open = useCallback(() => {
    setIsOpen(true);
    setActiveIndex(0);
  }, []);

  const close = useCallback(() => {
    setIsOpen(false);
    setQuery("");
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setIsOpen((prev) => !prev);
      } else if (event.key === "Escape") {
        setIsOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    window.setTimeout(() => inputRef.current?.focus(), 10);
    let active = true;
    const load = async () => {
      setLoading(true);
      const tasks: Promise<void>[] = [
        apiRequest<ArchiveWork[]>("/works")
          .then((items) => {
            if (active) setWorks(items);
          })
          .catch(() => undefined),
      ];
      if (user) {
        tasks.push(
          apiRequest<LibraryItem[]>("/library")
            .then((items) => {
              if (active) setLibraryItems(items);
            })
            .catch(() => undefined),
        );
      }
      await Promise.all(tasks);
      if (active) setLoading(false);
    };
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isOpen, user]);

  const navigate = useCallback(
    (href: string) => {
      close();
      router.push(href);
    },
    [close, router],
  );

  const entries = useMemo<ResultEntry[]>(() => {
    const keyword = query.trim().toLowerCase();
    const match = (...fields: (string | null | undefined)[]) =>
      !keyword ||
      fields.some((field) => field?.toLowerCase().includes(keyword));

    const results: ResultEntry[] = [];

    for (const item of workbenchItems) {
      if (match(item.title, item.subtitle)) {
        results.push({
          id: `wb-${item.id}`,
          section: item.group === "person" ? "当前书籍已出场人物" : "当前书籍章节",
          title: item.title,
          subtitle: item.subtitle,
          icon:
            item.group === "person" ? (
              <UserRound size={15} className="text-teal-archive" />
            ) : (
              <BookOpenText size={15} className="text-indigo-archive" />
            ),
          action: () => {
            close();
            item.onSelect();
          },
        });
      }
    }

    for (const work of works) {
      if (match(work.title, work.author, work.tags.join(" "), work.region)) {
        results.push({
          id: `work-${work.slug}`,
          section: "公共档案",
          title: work.title,
          subtitle: `${work.author} · ${work.people} 人物 · ${work.clues} 线索`,
          icon: <BookMarked size={15} className="text-teal-archive" />,
          action: () => navigate(`/works/${work.slug}`),
        });
      }
    }

    for (const item of user ? libraryItems : []) {
      if (match(item.title, item.author, item.tags.join(" "))) {
        const href =
          item.visibility === "private" || !item.work_slug
            ? `/library/${item.id}`
            : `/works/${item.work_slug}`;
        results.push({
          id: `lib-${item.id}`,
          section: "私人档案",
          title: item.title,
          subtitle: `${item.author} · 读至第 ${item.current_chapter} 章`,
          icon: <FolderLock size={15} className="text-amber-archive" />,
          action: () => navigate(href),
        });
      }
    }

    const shortcuts: ResultEntry[] = [
      {
        id: "go-public",
        section: "快捷入口",
        title: "浏览公共档案库",
        subtitle: "查看全部已发布的推理作品结构化档案",
        icon: <BookOpenText size={15} className="text-ink-muted" />,
        action: () => navigate("/"),
      },
      {
        id: "go-private",
        section: "快捷入口",
        title: "打开我的私人档案",
        subtitle: "继续阅读记录与私密上传书籍",
        icon: <FolderLock size={15} className="text-ink-muted" />,
        action: () => navigate("/?scope=private"),
      },
      {
        id: "go-import",
        section: "快捷入口",
        title: "上传新书籍",
        subtitle: "导入 EPUB / TXT / PDF 并自动预解析信息",
        icon: <BookUp size={15} className="text-ink-muted" />,
        action: () => navigate("/library/import"),
      },
      {
        id: "go-maintenance",
        section: "快捷入口",
        title: "前往档案维护中心",
        subtitle: "处理自己维护作品与版本的公开反馈",
        icon: <Wrench size={15} className="text-ink-muted" />,
        action: () => navigate("/maintenance"),
      },
      {
        id: "go-feedback",
        section: "快捷入口",
        title: "提交公开反馈",
        subtitle: "报告内容纠错、版本问题或界面建议",
        icon: <MessageSquareText size={15} className="text-ink-muted" />,
        action: () => navigate("/feedback"),
      },
    ];

    for (const item of shortcuts) {
      if (match(item.title, item.subtitle)) {
        results.push(item);
      }
    }

    return results.slice(0, 18);
  }, [close, libraryItems, navigate, query, user, workbenchItems, works]);

  const clampedIndex =
    entries.length === 0 ? 0 : Math.min(activeIndex, entries.length - 1);

  const grouped = useMemo(() => {
    const map = new Map<string, { entry: ResultEntry; flatIndex: number }[]>();
    entries.forEach((entry, flatIndex) => {
      const list = map.get(entry.section) ?? [];
      list.push({ entry, flatIndex });
      map.set(entry.section, list);
    });
    return [...map.entries()];
  }, [entries]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (entries.length > 0) {
        setActiveIndex((prev) => (prev + 1) % entries.length);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (entries.length > 0) {
        setActiveIndex((prev) => (prev - 1 + entries.length) % entries.length);
      }
    } else if (event.key === "Enter" && entries[clampedIndex]) {
      event.preventDefault();
      entries[clampedIndex].action();
    }
  };

  return (
    <CommandPaletteContext.Provider value={{ open, close, setWorkbenchItems }}>
      {children}
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-ink/45 backdrop-blur-[2px] px-4 pt-[10vh]"
          role="dialog"
          aria-modal="true"
          aria-label="全局档案检索"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-2xl">
            <div className="flex items-center gap-3 border-b border-line px-4 py-3.5 bg-paper/50">
              <Search size={17} className="shrink-0 text-teal-archive" />
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleKeyDown}
                placeholder="搜索作品、作者、标签，或当前书籍已出场人物与章节…"
                className="w-full bg-transparent text-sm text-ink placeholder:text-ink-subtle focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="清空搜索词"
                  className="rounded p-1 text-ink-muted hover:bg-paper-muted hover:text-ink cursor-pointer"
                >
                  <X size={15} />
                </button>
              )}
              <kbd className="hidden sm:inline-flex items-center rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                ESC
              </kbd>
            </div>

            <div className="max-h-[58vh] overflow-y-auto p-2">
              {loading && entries.length === 0 && (
                <div className="flex items-center justify-center gap-2 py-10 text-xs text-ink-muted">
                  <Sparkles size={14} className="animate-pulse text-teal-archive" />
                  <span>正在检索档案索引…</span>
                </div>
              )}

              {!loading && entries.length === 0 && (
                <div className="py-10 text-center">
                  <p className="text-sm font-medium text-ink">未找到匹配条目</p>
                  <p className="mt-1 text-xs text-ink-muted">
                    换个书名、作者或标签关键词试试
                  </p>
                </div>
              )}

              {grouped.map(([section, items]) => (
                <div key={section} className="mb-2 last:mb-0">
                  <div className="px-2.5 py-1.5 text-[11px] font-semibold tracking-wider text-ink-subtle">
                    {section}
                  </div>
                  <div className="space-y-0.5">
                    {items.map(({ entry, flatIndex }) => {
                      const active = flatIndex === clampedIndex;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onMouseEnter={() => setActiveIndex(flatIndex)}
                          onClick={entry.action}
                          className={cn(
                            "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors cursor-pointer",
                            active
                              ? "bg-teal-soft/75 text-ink"
                              : "text-ink hover:bg-paper-muted/70",
                          )}
                        >
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-surface">
                            {entry.icon}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium">
                              {entry.title}
                            </div>
                            <div className="truncate text-xs text-ink-muted">
                              {entry.subtitle}
                            </div>
                          </div>
                          {active && (
                            <CornerDownLeft
                              size={14}
                              className="shrink-0 text-teal-archive"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between border-t border-line bg-paper/70 px-4 py-2 text-[11px] text-ink-subtle">
              <span>方向键选择 · 回车直达</span>
              <span>ESC 关闭</span>
            </div>
          </div>
        </div>
      )}
    </CommandPaletteContext.Provider>
  );
}
