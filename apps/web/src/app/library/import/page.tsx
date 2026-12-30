"use client";

import Link from "next/link";
import {
  type ChangeEvent,
  type DragEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  BookCheck,
  BookOpenText,
  CheckCircle2,
  FileText,
  GitMerge,
  LoaderCircle,
  LockKeyhole,
  LogIn,
  RotateCw,
  Scissors,
  Sparkles,
  Upload,
  Users,
  X,
} from "lucide-react";
import { useBalance, BookQuote, canPay, fmt, total, type Balance } from "@/components/point-balance";
import { AppHeader } from "@/components/app-header";
import { useAuth } from "@/components/auth-provider";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, Skeleton } from "@/components/ui/empty-state";
import { useToast } from "@/components/ui/toast";
import {
  ApiError,
  apiRequest,
  type BookImport,
  type BookImportStructure,
  type BookImportSummary,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatBytes, IMPORT_STAGE_LABELS, labelOf } from "@/lib/labels";

type StructureSegment = {
  source_number: number;
  start_block: number;
  end_block: number;
};

type StructureDraft = {
  title: string;
  parent_path: string[];
  segments: StructureSegment[];
};

function structureDrafts(
  chapters: BookImportStructure["chapters"],
): StructureDraft[] {
  return chapters.flatMap((chapter) => {
    const blockCount = chapter.block_count;
    if (blockCount === 0) return [];
    return [
      {
        title: chapter.title,
        parent_path: (chapter.structural_path ?? []).slice(0, -1),
        segments: [
          {
            source_number: chapter.number,
            start_block: 0,
            end_block: blockCount,
          },
        ],
      },
    ];
  });
}

function importBadgeTone(item: BookImportSummary): BadgeTone {
  if (item.status === "failed") return "crimson";
  if (item.work_id) return "teal";
  if (item.structure_requires_review) return "amber";
  if (item.status === "completed") return "indigo";
  return "amber";
}

export default function ImportPage() {
  const { user, loading } = useAuth();
  const {balance,reload,error:balanceError} = useBalance(user?.id);
  const toast = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const refreshGeneration = useRef(0);
  const optimisticImports = useRef(new Map<string, BookImportSummary>());
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [imports, setImports] = useState<BookImportSummary[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");

  const applyImport = useCallback((updated: BookImportSummary) => {
    refreshGeneration.current += 1;
    optimisticImports.current.set(updated.id, updated);
    setImports((current) => [
      updated,
      ...current.filter((item) => item.id !== updated.id),
    ]);
  }, []);

  const refreshImports = useCallback(async () => {
    if (!user) return;
    const requestId = ++refreshGeneration.current;
    try {
      const items = await apiRequest<BookImportSummary[]>("/imports");
      if (requestId !== refreshGeneration.current) return;
      const serverIds = new Set(items.map((item) => item.id));
      for (const itemId of serverIds) optimisticImports.current.delete(itemId);
      const pending = [...optimisticImports.current.values()].filter(
        (item) => !serverIds.has(item.id),
      );
      setImports([...pending, ...items]);
    } catch (caught) {
      if (requestId !== refreshGeneration.current) return;
      if (!(caught instanceof ApiError && caught.status === 401)) {
        setError(
          caught instanceof ApiError ? caught.message : "读取上传记录失败",
        );
      }
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setTimeout(() => {
      void refreshImports();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      refreshGeneration.current += 1;
    };
  }, [user, refreshImports]);

  useEffect(() => {
    if (
      !imports.some(
        (item) => item.status === "queued" || item.status === "parsing",
      )
    ) {
      return;
    }
    let active = true;
    let timer = 0;
    const poll = async (): Promise<void> => {
      if (document.visibilityState === "visible") {
        await refreshImports();
      }
      if (active) timer = window.setTimeout(() => void poll(), 1500);
    };
    timer = window.setTimeout(() => void poll(), 1500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [imports, refreshImports]);

  const handleImportChanged = useCallback(
    (updated: BookImportSummary) => {
      applyImport(updated);
      void reload();
      void refreshImports();
    },
    [applyImport, refreshImports, reload],
  );

  const chooseFile = (file?: File) => {
    if (!file) return;
    if (!/\.(epub|txt|pdf)$/i.test(file.name)) {
      setError("请选择 EPUB、TXT 或 PDF 文件");
      return;
    }
    setSelectedFile(file);
    setError("");
  };

  const handleFileInput = (event: ChangeEvent<HTMLInputElement>) =>
    chooseFile(event.target.files?.[0]);

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    chooseFile(event.dataTransfer.files[0]);
  };

  const upload = async () => {
    if (!selectedFile) return;
    setUploading(true);
    setError("");
    const body = new FormData();
    body.append("file", selectedFile);
    try {
      const created = await apiRequest<BookImport>("/imports", {
        method: "POST",
        body,
      });
      applyImport(created);
      setSelectedFile(null);
      if (fileInput.current) fileInput.current.value = "";
      toast.push("文件已上传，正在自动解析章节与书籍信息", "success");
      void refreshImports();
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "上传失败，请稍后重试",
      );
    } finally {
      setUploading(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-paper">
        <AppHeader />
        <main className="mx-auto max-w-5xl px-4 py-10 space-y-4">
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </main>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-paper">
        <AppHeader />
        <main className="mx-auto max-w-xl px-4 py-16">
          <EmptyState
            icon={<LogIn size={22} />}
            title="登录后上传书籍"
            description="私人文件仅你本人可见；公开文件经查重后直接进入公共档案库，由你负责维护。"
            action={
              <Link href="/login?next=/library/import">
                <Button variant="primary">
                  <LogIn size={15} />
                  <span>登录或注册</span>
                </Button>
              </Link>
            }
          />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-paper">
      <AppHeader />
      <main className="mx-auto max-w-7xl px-4 pt-8 pb-16 sm:px-6 sm:pt-12 space-y-6">
        <header className="flex flex-col gap-4 px-1 pt-2 sm:flex-row sm:items-end sm:justify-between animate-rise">
          <div>
            <p className="text-[15px] font-semibold text-teal-archive">
              Archive Import
            </p>
            <h1 className="mt-1 font-display text-[34px] sm:text-[44px] font-semibold leading-[1.08] tracking-[-0.022em] text-ink">
              上传书籍
            </h1>
            <p className="mt-2.5 text-[15px] sm:text-[17px] leading-relaxed text-ink-muted">
              {user.display_name} · 系统结合封面、序章或目录自动预解析书籍信息，你只需选择私人或公共入库。
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void refreshImports()}
          >
            <RotateCw size={14} />
            <span>刷新进度</span>
          </Button>
        </header>

        <section className="grid grid-cols-1 gap-6 lg:grid-cols-[380px_minmax(0,1fr)] items-start">
          <div className="rounded-2xl p-5 space-y-4 lg:sticky lg:top-20 apple-card">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-teal-archive tabular-nums text-xs font-semibold text-white">
                01
              </span>
              <div>
                <h2 className="text-[15px] font-semibold text-ink">上传新书</h2>
                <p className="text-xs text-ink-muted">
                  支持 EPUB / TXT / 文本型 PDF
                </p>
              </div>
            </div>

            <input
              ref={fileInput}
              className="sr-only"
              accept=".epub,.txt,.pdf"
              onChange={handleFileInput}
              type="file"
            />

            <div
              onDragEnter={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={cn(
                "flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 py-10 text-center transition-[background-color,border-color,transform] duration-300 ease-spring",
                dragging
                  ? "border-teal-archive bg-teal-soft/45"
                  : "border-line-strong bg-ink/[0.025] hover:border-teal-archive/60 hover:bg-teal-archive/[0.04]",
              )}
            >
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-teal-soft text-teal-archive">
                <BookOpenText size={22} />
              </div>
              <strong className="font-display text-base font-semibold text-ink">
                拖入小说文件
              </strong>
              <span className="mt-1 text-xs text-ink-muted">
                上传后可查看整书报价与点数余额
              </span>
              <Button
                variant="secondary"
                size="sm"
                className="mt-4"
                onClick={() => fileInput.current?.click()}
              >
                <FileText size={14} />
                <span>选择文件</span>
              </Button>
            </div>

            <Link href="/points" className="flex justify-between items-center bg-teal-soft text-teal-deep p-3 rounded-xl text-sm">
             <span>{balance?balance.verified?balance.personal?"个人密钥 · 平台扣 0 点":"可用 "+fmt(total(balance))+" 点":"请验证邮箱领取本月点数":balanceError||"读取余额中…"}</span><b>点数与模型 ›</b>
            </Link>
            {selectedFile && (
              <div className="flex items-center gap-3 rounded-xl px-3.5 py-2.5 bg-teal-soft">
                <FileText size={18} className="shrink-0 text-teal-archive" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-ink">
                    {selectedFile.name}
                  </div>
                  <div className="tabular-nums text-[11px] text-ink-muted">
                    {formatBytes(selectedFile.size)}
                  </div>
                </div>
                <button
                  type="button"
                  title="移除文件"
                  aria-label="移除文件"
                  onClick={() => setSelectedFile(null)}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-ink/[0.08] hover:text-ink cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>
            )}

            {error && (
              <p
                role="alert"
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs text-crimson bg-crimson-soft"
              >
                <AlertCircle size={14} className="shrink-0" />
                <span>{error}</span>
              </p>
            )}

            <Button
              variant="primary"
              size="lg"
              className="w-full"
              disabled={!selectedFile || uploading || !balance?.verified}
              onClick={() => void upload()}
            >
              {uploading ? (
                <LoaderCircle size={16} className="animate-spin" />
              ) : (
                <Upload size={16} />
              )}
              <span>{uploading ? "正在上传…" : "上传并提取信息"}</span>
            </Button>
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink/[0.08] tabular-nums text-xs font-semibold text-ink">
                  02
                </span>
                <div>
                  <h2 className="text-[15px] font-semibold text-ink">上传与入库进度</h2>
                  <p className="text-xs text-ink-muted">
                    共 {imports.length} 条上传记录
                  </p>
                </div>
              </div>
            </div>

            {imports.length === 0 ? (
              <EmptyState
                icon={<BookCheck size={20} />}
                title="还没有上传记录"
                description="在左侧选择一本电子书后，解析进度、AI 预解析信息与入库选项会出现在这里。"
              />
            ) : (
              <div className="space-y-4">
                {imports.map((item) => (
                  <ImportRecord
                    key={`${item.id}:${item.stage}`}
                    item={item}
                    balance={balance}
                    onChanged={handleImportChanged}
                  />
                ))}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

function ImportRecord({
  balance,
  item,
  onChanged,
}: {
  item: BookImportSummary;
  balance: Balance|null;
  onChanged: (updated: BookImportSummary) => void;
}) {
  const toast = useToast();
  const active = item.status === "queued" || item.status === "parsing";
  const awaiting =
    item.status === "completed" &&
    !item.work_id &&
    !item.structure_requires_review;
  const [visibility, setVisibility] = useState<"private" | "public" | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [savingStructure, setSavingStructure] = useState(false);
  const [structureExpanded, setStructureExpanded] = useState(false);
  const [loadingStructure, setLoadingStructure] = useState(false);
  const [structureDetail, setStructureDetail] =
    useState<BookImportStructure | null>(null);
  const [drafts, setDrafts] = useState<StructureDraft[]>([]);
  const [error, setError] = useState("");

  const loadStructure = async () => {
    if (structureExpanded) {
      setStructureExpanded(false);
      return;
    }
    setStructureExpanded(true);
    if (structureDetail) return;
    setLoadingStructure(true);
    setError("");
    try {
      const detail = await apiRequest<BookImportStructure>(
        `/imports/${item.id}/structure`,
      );
      setStructureDetail(detail);
      setDrafts(structureDrafts(detail.chapters));
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "无法读取章节结构",
      );
    } finally {
      setLoadingStructure(false);
    }
  };

  const updateDraft = (index: number, patch: Partial<StructureDraft>) => {
    setDrafts((current) =>
      current.map((draft, draftIndex) =>
        draftIndex === index ? { ...draft, ...patch } : draft,
      ),
    );
  };

  const mergeWithPrevious = (index: number) => {
    if (index === 0) return;
    setDrafts((current) =>
      current.flatMap((draft, draftIndex) => {
        if (draftIndex === index - 1) {
          return [
            {
              ...draft,
              segments: [...draft.segments, ...current[index].segments],
            },
          ];
        }
        return draftIndex === index ? [] : [draft];
      }),
    );
  };

  const splitAtHeading = (index: number, blockIndex: number, title: string) => {
    setDrafts((current) =>
      current.flatMap((draft, draftIndex) => {
        if (draftIndex !== index || draft.segments.length !== 1) return [draft];
        const segment = draft.segments[0];
        if (
          blockIndex <= segment.start_block ||
          blockIndex >= segment.end_block
        ) {
          return [draft];
        }
        return [
          {
            ...draft,
            segments: [{ ...segment, end_block: blockIndex }],
          },
          {
            title,
            parent_path: draft.parent_path,
            segments: [{ ...segment, start_block: blockIndex }],
          },
        ];
      }),
    );
  };

  const saveStructure = async () => {
    setSavingStructure(true);
    setError("");
    try {
      const updated = await apiRequest<BookImport>(
        `/imports/${item.id}/structure`,
        {
          method: "PUT",
          body: JSON.stringify({ chapters: drafts }),
        },
      );
      toast.push("章节结构已保存，继续进入入库确认", "success");
      onChanged(updated);
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "无法保存章节结构",
      );
    } finally {
      setSavingStructure(false);
    }
  };

  const finalize = async () => {
    if (!visibility) {
      setError("请选择私人档案或公共档案");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const finalized = await apiRequest<BookImport>(
        `/imports/${item.id}/finalize`,
        {
          method: "POST",
          body: JSON.stringify({
            visibility,
            quoted_points: balance?.personal?0:item.analysis_estimate?.points,
            model_source: balance?.personal?"personal":"platform",
            rights_confirmed: visibility === "public",
          }),
        },
      );
      toast.push("已进入档案库，阅读器立即可用", "success");
      onChanged(finalized);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "无法完成入库");
    } finally {
      setSaving(false);
    }
  };

  return (
    <article className="rounded-2xl p-5 space-y-4 apple-card">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-teal-archive bg-ink/[0.035]">
            <FileText size={17} />
          </span>
          <div className="min-w-0">
            <h3 className="font-display text-base font-semibold text-ink truncate">
              {item.detected_title || item.original_name}
            </h3>
            <p className="mt-0.5 tabular-nums text-[11px] text-ink-muted">
              {item.source_format.toUpperCase()} · {formatBytes(item.size_bytes)}
            </p>
          </div>
        </div>
        <Badge tone={importBadgeTone(item)}>
          {item.stage === "ready_for_analysis"
            ? "已进入档案库"
            : labelOf(IMPORT_STAGE_LABELS, item.stage, item.stage)}
        </Badge>
      </header>

      <div className="flex items-center gap-3" aria-label={`解析进度 ${item.progress}%`}>
        <div className="h-1 flex-1 overflow-hidden rounded-full bg-ink/[0.07]">
          <div
            className={cn(
              "h-full rounded-full transition-all duration-500",
              item.status === "failed"
                ? "bg-crimson"
                : item.work_id
                  ? "bg-teal-archive"
                  : "bg-amber-archive",
            )}
            style={{ width: `${item.progress}%` }}
          />
        </div>
        <span className="text-xs font-semibold tabular-nums text-ink-muted">
          {item.progress}%
        </span>
      </div>

      {active && (
        <p className="flex items-center gap-2 text-xs text-amber-archive">
          <LoaderCircle size={14} className="animate-spin shrink-0" />
          <span>
            {item.stage === "detecting_metadata"
              ? "正在根据封面、序章或目录预解析书籍信息…"
              : "正在提取正文并建立章节结构…"}
          </span>
        </p>
      )}

      {awaiting && balance && <BookQuote balance={balance} points={item.analysis_estimate?.points} estimated={item.analysis_estimate??undefined}/>}
      {/* 按需加载低置信度章节结构复核 */}
      {item.structure_requires_review && (
        <div className="rounded-xl p-4 space-y-3 bg-amber-soft">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 flex-1 min-w-52">
              <AlertCircle
                size={16}
                className="mt-0.5 shrink-0 text-amber-archive"
              />
              <div>
                <strong className="text-[15px] font-semibold text-ink">
                  请复核章节结构
                </strong>
                <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
                  系统发现异常偏长章节。可改名和层级、合并相邻章节，或从内部标题处分拆；保存时会校验正文不丢失、不重复。
                </p>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={loadingStructure}
              onClick={() => void loadStructure()}
            >
              {loadingStructure
                ? "正在读取…"
                : structureExpanded
                  ? "收起复核"
                  : "复核章节结构"}
            </Button>
          </div>

          {item.structure_warnings.length > 0 && (
            <ul className="list-disc pl-5 text-xs text-amber-archive space-y-0.5">
              {item.structure_warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}

          {structureExpanded && loadingStructure && (
            <p className="flex items-center gap-2 text-xs text-ink-muted">
              <LoaderCircle size={14} className="animate-spin" />
              <span>正在读取章节结构…</span>
            </p>
          )}

          {structureExpanded && structureDetail && (
            <div className="max-h-96 overflow-y-auto space-y-2.5 pr-1">
              {drafts.map((draft, index) => {
                const segment =
                  draft.segments.length === 1 ? draft.segments[0] : null;
                const source = segment
                  ? structureDetail.chapters.find(
                      (chapter) => chapter.number === segment.source_number,
                    )
                  : null;
                const headings =
                  source && segment
                    ? source.headings.filter(
                        (heading) =>
                          heading.block_index > segment.start_block &&
                          heading.block_index < segment.end_block,
                      )
                    : [];

                return (
                  <div
                    key={`${draft.segments.map((part) => `${part.source_number}:${part.start_block}-${part.end_block}`).join("+")}:${index}`}
                    className="rounded-2xl p-3 space-y-2.5 apple-card"
                  >
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[32px_1fr_1fr] items-end">
                      <span className="tabular-nums text-xs font-semibold text-ink-subtle pb-2">
                        #{index + 1}
                      </span>
                      <label className="space-y-1 text-xs">
                        <span className="text-ink-muted">章节名</span>
                        <input
                          value={draft.title}
                          onChange={(event) =>
                            updateDraft(index, { title: event.target.value })
                          }
                          className="h-8.5 w-full rounded-lg px-2.5 text-xs text-ink apple-field"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="text-ink-muted">上级层级</span>
                        <input
                          placeholder="例如：第一部 / 第一卷"
                          value={draft.parent_path.join(" / ")}
                          onChange={(event) =>
                            updateDraft(index, {
                              parent_path: event.target.value
                                .split("/")
                                .map((part) => part.trim())
                                .filter(Boolean),
                            })
                          }
                          className="h-8.5 w-full rounded-lg px-2.5 text-xs text-ink apple-field"
                        />
                      </label>
                    </div>

                    {(index > 0 || headings.length > 0) && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {index > 0 && (
                          <Button
                            variant="secondary"
                            size="xs"
                            onClick={() => mergeWithPrevious(index)}
                          >
                            <GitMerge size={12} />
                            <span>并入上一章</span>
                          </Button>
                        )}
                        {headings.map((heading) => (
                          <Button
                            key={heading.block_index}
                            variant="secondary"
                            size="xs"
                            onClick={() =>
                              splitAtHeading(
                                index,
                                heading.block_index,
                                heading.title,
                              )
                            }
                          >
                            <Scissors size={12} />
                            <span>从“{heading.title}”处分拆</span>
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {error && (
            <p className="flex items-center gap-1.5 text-xs text-crimson">
              <AlertCircle size={14} />
              <span>{error}</span>
            </p>
          )}

          {structureExpanded && structureDetail && (
            <Button
              variant="primary"
              disabled={drafts.length === 0 || savingStructure}
              onClick={() => void saveStructure()}
            >
              {savingStructure ? (
                <LoaderCircle size={15} className="animate-spin" />
              ) : (
                <BookCheck size={15} />
              )}
              <span>{savingStructure ? "正在保存…" : "保存结构并继续"}</span>
            </Button>
          )}
        </div>
      )}

      {/* AI 预解析结果与入库选择 */}
      {awaiting && (
        <div className="border-t border-line pt-4 space-y-4">
          <div className="rounded-xl p-4 space-y-3 bg-ink/[0.035]">
            <div className="flex items-start gap-2">
              <Sparkles size={15} className="mt-0.5 shrink-0 text-teal-archive" />
              <div>
                <strong className="text-xs font-semibold text-ink">
                  AI 预解析结果
                </strong>
                <p className="text-[11px] text-ink-muted">
                  来自文件元数据、封面、序章或目录；无需手动填写
                </p>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs sm:grid-cols-3">
              <div>
                <dt className="text-[11px] text-ink-subtle">书名</dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {item.detected_title || "未识别"}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-ink-subtle">作者</dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {item.detected_author || "待后续补充"}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-ink-subtle">出版社</dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {item.publisher || "未识别"}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-ink-subtle">译者</dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {item.translator || "未识别"}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-ink-subtle">ISBN</dt>
                <dd className="mt-0.5 tabular-nums text-ink">
                  {item.isbn || "未识别"}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-ink-subtle">标签</dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {item.detected_tags.join("、") || "未识别"}
                </dd>
              </div>
            </dl>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-ink">
              选择这本书要放入哪类档案：
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setVisibility("private");
                  setError("");
                }}
                className={cn(
                  "flex flex-col items-start gap-1 rounded-2xl p-4 text-left transition-all duration-200 cursor-pointer",
                  visibility === "private"
                    ? "bg-teal-soft shadow-[0_0_0_2px_var(--color-teal-archive)]"
                    : "bg-ink/[0.035] hover:bg-ink/[0.06]",
                )}
              >
                <div className="flex items-center gap-2 font-semibold text-sm text-ink">
                  <LockKeyhole size={15} className="text-amber-archive" />
                  <span>私人档案</span>
                </div>
                <span className="text-xs text-ink-muted">
                  只有你能阅读和查看分析。
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setVisibility("public");
                  setError("");
                }}
                className={cn(
                  "flex flex-col items-start gap-1 rounded-2xl p-4 text-left transition-all duration-200 cursor-pointer",
                  visibility === "public"
                    ? "bg-teal-soft shadow-[0_0_0_2px_var(--color-teal-archive)]"
                    : "bg-ink/[0.035] hover:bg-ink/[0.06]",
                )}
              >
                <div className="flex items-center gap-2 font-semibold text-sm text-ink">
                  <Users size={15} className="text-teal-archive" />
                  <span>公共档案</span>
                </div>
                <span className="text-xs text-ink-muted">
                  所有人可阅读；选择即确认拥有公开传播授权。
                </span>
              </button>
            </div>
          </div>

          {error && (
            <p className="flex items-center gap-1.5 text-xs text-crimson">
              <AlertCircle size={14} />
              <span>{error}</span>
            </p>
          )}

          <Button
            variant="primary"
            disabled={!visibility || saving || !canPay(balance,item.analysis_estimate?.points)}
            onClick={() => void finalize()}
          >
            {saving ? (
              <LoaderCircle size={15} className="animate-spin" />
            ) : (
              <BookCheck size={15} />
            )}
            <span>{saving ? "正在入库…" : "确认入库"}</span>
          </Button>
        </div>
      )}

      {item.work_id && (
        <div className="flex flex-col gap-3 rounded-xl p-3.5 sm:flex-row sm:items-center sm:justify-between bg-teal-soft">
          <div className="flex items-start gap-2.5">
            <CheckCircle2
              size={16}
              className="mt-0.5 shrink-0 text-teal-archive"
            />
            <div className="text-xs">
              <strong className="font-semibold text-ink">
                {item.chapter_count} 个章节 ·{" "}
                {item.visibility === "public" ? "公共档案" : "私人档案"}
              </strong>
              <p className="mt-0.5 text-ink-muted">
                阅读器已经可用，结构化分析将在后台继续。
              </p>
            </div>
          </div>
          <Link
            href={item.visibility === "public" ? "/" : "/?scope=private"}
            className="shrink-0"
          >
            <Button variant="secondary" size="sm">
              查看档案
            </Button>
          </Link>
        </div>
      )}

      {item.status === "failed" && (
        <p className="flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs text-crimson bg-crimson-soft">
          <AlertCircle size={14} className="shrink-0" />
          <span>{item.error || "无法解析该文件"}</span>
        </p>
      )}
    </article>
  );
}
