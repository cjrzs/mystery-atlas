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
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/20 px-4 pt-[12vh] backdrop-blur-[3px] animate-overlay-in"
          role="dialog"
          aria-modal="true"
          aria-label="全局档案检索"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <div className="w-full max-w-[640px] overflow-hidden rounded-[26px] material-glass animate-dialog-in">
            <div className="flex items-center gap-3 px-5 py-4">
              <Search size={22} strokeWidth={2.2} className="shrink-0 text-ink-subtle" />
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleKeyDown}
                placeholder="搜索作品、作者、人物与章节"
                className="w-full bg-transparent font-display text-[22px] font-normal tracking-[-0.01em] text-ink placeholder:text-ink-subtle/80 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="清空搜索词"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink/[0.12] text-surface transition-colors hover:bg-ink/[0.2] cursor-pointer"
                >
                  <X size={13} strokeWidth={3} />
                </button>
              )}
            </div>

            <div className="max-h-[56vh] overflow-y-auto border-t border-line/70 px-2.5 pb-2.5 pt-1.5">
              {loading && entries.length === 0 && (
                <div className="flex items-center justify-center gap-2 py-12 text-[13px] text-ink-muted">
                  <Sparkles size={14} className="animate-pulse text-teal-archive" />
                  <span>正在检索档案索引…</span>
                </div>
              )}

              {!loading && entries.length === 0 && (
                <div className="py-12 text-center">
                  <p className="text-[15px] font-medium text-ink">没有结果</p>
                  <p className="mt-1 text-[13px] text-ink-muted">
                    换个书名、作者或标签关键词试试
                  </p>
                </div>
              )}

              {grouped.map(([section, items]) => (
                <div key={section} className="mt-1.5 first:mt-0">
                  <div className="px-3 pb-1 pt-2 text-[12px] font-semibold text-ink-subtle">
                    {section}
                  </div>
                  <div className="space-y-px">
                    {items.map(({ entry, flatIndex }) => {
                      const active = flatIndex === clampedIndex;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onMouseEnter={() => setActiveIndex(flatIndex)}
                          onClick={entry.action}
                          className={cn(
                            "flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left cursor-pointer",
                            active ? "bg-teal-archive text-white" : "text-ink",
                          )}
                        >
                          <span
                            className={cn(
                              "flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px]",
                              active
                                ? "bg-white/20 [&_svg]:!text-white"
                                : "bg-surface shadow-[0_0_0_0.5px_var(--material-border),0_1px_2px_rgb(0_0_0/0.06)]",
                            )}
                          >
                            {entry.icon}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[14px] font-medium">
                              {entry.title}
                            </div>
                            <div
                              className={cn(
                                "truncate text-[12px]",
                                active ? "text-white/75" : "text-ink-muted",
                              )}
                            >
                              {entry.subtitle}
                            </div>
                          </div>
                          {active && (
                            <CornerDownLeft size={14} className="shrink-0 text-white/80" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between border-t border-line/70 px-5 py-2.5 text-[11px] text-ink-subtle">
              <span className="inline-flex items-center gap-1.5">
                <kbd className="rounded-[5px] bg-ink/[0.07] px-1.5 py-px font-sans">↑</kbd>
                <kbd className="rounded-[5px] bg-ink/[0.07] px-1.5 py-px font-sans">↓</kbd>
                <span>选择</span>
                <kbd className="ml-2 rounded-[5px] bg-ink/[0.07] px-1.5 py-px font-sans">↩</kbd>
                <span>打开</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <kbd className="rounded-[5px] bg-ink/[0.07] px-1.5 py-px font-sans">esc</kbd>
                <span>关闭</span>
              </span>
            </div>
          </div>
        </div>
      )}
    </CommandPaletteContext.Provider>
  );
}
