"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  LogIn,
  MessageSquareText,
  Send,
  Users,
} from "lucide-react";
import { AppHeader } from "@/components/app-header";
import { useAuth } from "@/components/auth-provider";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, Skeleton } from "@/components/ui/empty-state";
import { useToast } from "@/components/ui/toast";
import { apiRequest, type ArchiveFeedback } from "@/lib/api";
import {
  FEEDBACK_ENTITY_LABELS,
  FEEDBACK_STATUS_LABELS,
  labelOf,
} from "@/lib/labels";

function feedbackStatusTone(status: string): BadgeTone {
  if (status === "open") return "amber";
  if (status === "resolved") return "teal";
  if (status === "duplicate") return "indigo";
  return "neutral";
}

export default function FeedbackPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-paper">
          <AppHeader />
          <main className="mx-auto max-w-5xl px-4 py-10">
            <Skeleton className="h-64 w-full rounded-2xl" />
          </main>
        </div>
      }
    >
      <FeedbackContent />
    </Suspense>
  );
}

function FeedbackContent() {
  const { user, loading } = useAuth();
  const toast = useToast();
  const params = useSearchParams();
  const workId = params.get("work_id");
  const editionId = params.get("edition_id");
  const initialChapter = Number(params.get("chapter") || 0) || null;
  const [category, setCategory] = useState(workId ? "content" : "system");
  const [entityType, setEntityType] = useState(workId ? "work" : "interface");
  const [chapter, setChapter] = useState(initialChapter?.toString() ?? "");
  const [content, setContent] = useState("");
  const [existing, setExisting] = useState<ArchiveFeedback[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const query = workId
      ? `?work_id=${workId}${chapter ? `&through_chapter=${chapter}` : ""}`
      : "";
    apiRequest<ArchiveFeedback[]>(`/feedback${query}`)
      .then(setExisting)
      .catch(() => setExisting([]));
  }, [chapter, workId]);

  const submit = async () => {
    if (content.trim().length < 3) {
      setError("请至少填写 3 个字，具体描述发现的问题");
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest("/feedback", {
        method: "POST",
        body: JSON.stringify({
          work_id: workId,
          edition_id: editionId,
          entity_type: entityType,
          category,
          chapter: chapter ? Number(chapter) : null,
          content,
        }),
      });
      setContent("");
      setSent(true);
      setError("");
      toast.push("公开反馈已提交至对应维护者队列", "success");
    } catch {
      setError("反馈提交失败，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  };

  const markSameIssue = async (id: string) => {
    try {
      await apiRequest(`/feedback/${id}/same`, { method: "POST" });
      setExisting((current) =>
        current.map((entry) =>
          entry.id === id
            ? { ...entry, same_issue_count: entry.same_issue_count + 1 }
            : entry,
        ),
      );
      toast.push("已记录“我也遇到”", "info");
    } catch {
      toast.push("操作失败，请稍后重试", "error");
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-paper">
        <AppHeader />
        <main className="mx-auto max-w-5xl px-4 py-10">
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
            title="登录后提交公开反馈"
            description="公开反馈会进入对应档案维护者的问题单队列，帮助整本书的人物、关系与证据持续完善。"
            action={
              <Link href="/login?next=/feedback">
                <Button variant="primary">
                  <LogIn size={15} />
                  <span>登录</span>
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
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8 space-y-6">
        <header className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-teal-archive font-semibold">
            Public Feedback
          </p>
          <h1 className="mt-1.5 font-serif text-2xl sm:text-3xl font-bold text-ink">
            {workId ? "反馈档案内容" : "反馈网站与功能问题"}
          </h1>
          <p className="mt-2 text-xs text-ink-muted">
            反馈会公开展示，请不要写出当前章节之后的剧情或最终答案。
          </p>
        </header>

        <section className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px] items-start">
          {/* 提交表单 */}
          <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="space-y-1.5 text-xs">
                <span className="font-semibold text-ink">反馈类型</span>
                <select
                  value={category}
                  onChange={(event) => setCategory(event.target.value)}
                  className="h-10 w-full rounded-xl border border-line bg-paper/60 px-3 text-sm text-ink focus:border-teal-archive focus:bg-surface focus:outline-none"
                >
                  <option value="content">内容错误</option>
                  <option value="version">版本或正文</option>
                  <option value="system">界面与功能</option>
                </select>
              </label>

              <label className="space-y-1.5 text-xs">
                <span className="font-semibold text-ink">反馈对象</span>
                <select
                  value={entityType}
                  onChange={(event) => setEntityType(event.target.value)}
                  className="h-10 w-full rounded-xl border border-line bg-paper/60 px-3 text-sm text-ink focus:border-teal-archive focus:bg-surface focus:outline-none"
                >
                  <option value="work">作品档案</option>
                  <option value="person">人物</option>
                  <option value="relation">人物关系</option>
                  <option value="case">案件</option>
                  <option value="clue">线索证据</option>
                  <option value="interface">界面与交互</option>
                </select>
              </label>

              <label className="space-y-1.5 text-xs">
                <span className="font-semibold text-ink">涉及章节</span>
                <input
                  min="1"
                  type="number"
                  value={chapter}
                  onChange={(event) => setChapter(event.target.value)}
                  placeholder="无剧透可留空"
                  className="h-10 w-full rounded-xl border border-line bg-paper/60 px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-teal-archive focus:bg-surface focus:outline-none"
                />
              </label>
            </div>

            <label className="block space-y-1.5 text-xs">
              <span className="font-semibold text-ink">问题描述</span>
              <textarea
                rows={6}
                value={content}
                onChange={(event) => {
                  setContent(event.target.value);
                  setSent(false);
                }}
                placeholder="请说明具体哪里有误，并尽量附上原文段落或位置线索。不要包含后续剧透。"
                className="w-full rounded-xl border border-line bg-paper/60 p-3.5 text-sm leading-relaxed text-ink placeholder:text-ink-subtle focus:border-teal-archive focus:bg-surface focus:outline-none"
              />
            </label>

            {error && (
              <p className="flex items-center gap-1.5 text-xs text-crimson">
                <AlertCircle size={14} />
                <span>{error}</span>
              </p>
            )}

            {sent && (
              <p className="flex items-center gap-1.5 rounded-xl border border-teal-archive/25 bg-teal-soft/50 px-3.5 py-2 text-xs font-medium text-teal-archive">
                <CheckCircle2 size={14} />
                <span>反馈已提交给对应维护者，感谢你完善档案质量！</span>
              </p>
            )}

            <Button
              variant="primary"
              size="lg"
              disabled={submitting}
              onClick={() => void submit()}
            >
              <Send size={15} />
              <span>{submitting ? "正在提交…" : "提交公开反馈"}</span>
            </Button>
          </div>

          {/* 相似反馈对照 */}
          <aside className="rounded-2xl border border-line bg-surface overflow-hidden">
            <div className="flex items-center gap-2 border-b border-line bg-paper/70 px-4 py-3">
              <MessageSquareText size={15} className="text-teal-archive" />
              <div>
                <strong className="block text-sm font-bold text-ink">
                  已有相似反馈
                </strong>
                <span className="text-[11px] text-ink-muted">
                  提交前先看一眼，同类问题直接点“我也遇到”
                </span>
              </div>
            </div>

            <div className="p-3.5 space-y-2.5 max-h-[540px] overflow-y-auto">
              {existing.slice(0, 8).map((item) => (
                <article
                  key={item.id}
                  className="rounded-xl border border-line bg-paper/55 p-3.5 space-y-2"
                >
                  <header className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-ink-muted">
                      {labelOf(FEEDBACK_ENTITY_LABELS, item.entity_type)} ·{" "}
                      {item.chapter ? `第 ${item.chapter} 章` : "全局"}
                    </span>
                    <Badge tone={feedbackStatusTone(item.status)}>
                      {labelOf(FEEDBACK_STATUS_LABELS, item.status)}
                    </Badge>
                  </header>
                  <p className="text-xs leading-relaxed text-ink">
                    {item.content}
                  </p>
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => void markSameIssue(item.id)}
                  >
                    <Users size={12} />
                    <span>我也遇到 · {item.same_issue_count}</span>
                  </Button>
                </article>
              ))}

              {existing.length === 0 && (
                <div className="py-10 text-center text-xs text-ink-muted">
                  当前范围下暂时没有相似反馈。
                </div>
              )}
            </div>
          </aside>
        </section>
      </main>
    </div>
  );
}
