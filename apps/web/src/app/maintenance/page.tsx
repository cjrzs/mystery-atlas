"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  BookOpenText,
  CheckCircle2,
  CircleDot,
  History,
  LoaderCircle,
  LogIn,
  MessageSquareText,
  RotateCw,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { AppHeader } from "@/components/app-header";
import { useAuth } from "@/components/auth-provider";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, Skeleton } from "@/components/ui/empty-state";
import { useToast } from "@/components/ui/toast";
import {
  apiRequest,
  type ArchiveFeedback,
  type MaintenanceOverview,
} from "@/lib/api";
import { cn } from "@/lib/cn";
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

export default function MaintenancePage() {
  const { user, loading } = useAuth();
  const toast = useToast();
  const [overview, setOverview] = useState<MaintenanceOverview | null>(null);
  const [feedback, setFeedback] = useState<ArchiveFeedback[]>([]);
  const [selected, setSelected] = useState<ArchiveFeedback | null>(null);
  const [resolution, setResolution] = useState("");
  const [changeSummary, setChangeSummary] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (!user) return;
    try {
      const [nextOverview, nextFeedback] = await Promise.all([
        apiRequest<MaintenanceOverview>("/maintenance/overview"),
        apiRequest<ArchiveFeedback[]>("/maintenance/feedback"),
      ]);
      setOverview(nextOverview);
      setFeedback(nextFeedback);
      setSelected((current) =>
        current
          ? nextFeedback.find((item) => item.id === current.id) ?? null
          : nextFeedback[0] ?? null,
      );
      setError("");
    } catch {
      setError("读取维护任务失败，请稍后重试");
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    Promise.all([
      apiRequest<MaintenanceOverview>("/maintenance/overview"),
      apiRequest<ArchiveFeedback[]>("/maintenance/feedback"),
    ])
      .then(([nextOverview, nextFeedback]) => {
        if (!active) return;
        setOverview(nextOverview);
        setFeedback(nextFeedback);
        setSelected(nextFeedback[0] ?? null);
        if (nextFeedback[0]) setResolution(nextFeedback[0].resolution);
      })
      .catch(() => {
        if (active) setError("读取维护任务失败，请稍后重试");
      });
    return () => {
      active = false;
    };
  }, [user]);

  const resolve = async (status: "resolved" | "closed" | "duplicate") => {
    if (!selected) return;
    setSaving(true);
    try {
      await apiRequest(`/maintenance/feedback/${selected.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          status,
          resolution,
          change_summary: changeSummary,
        }),
      });
      setResolution("");
      setChangeSummary("");
      toast.push("反馈状态已更新并记录版本变更", "success");
      await refresh();
    } catch {
      toast.push("保存处理结果失败，请稍后重试", "error");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-paper">
        <AppHeader />
        <main className="mx-auto max-w-6xl px-4 py-8 space-y-4">
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-80 w-full rounded-2xl" />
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
            title="登录后进入档案维护中心"
            description="作品与版本维护者可在此处理读者提交的公开反馈、修正结构化档案并留下不可变修订记录。"
            action={
              <Link href="/login?next=/maintenance">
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
        <header className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5 sm:flex-row sm:items-end sm:justify-between sm:p-7">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-teal-archive font-semibold">
              Archive Maintenance
            </p>
            <h1 className="mt-1.5 font-serif text-2xl sm:text-3xl font-bold text-ink">
              档案维护中心
            </h1>
            <p className="mt-1.5 text-sm text-ink-muted">
              直接修正所负责作品与版本的结构化档案，每次修正自动生成可追溯的版本记录。
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => void refresh()}>
            <RotateCw size={14} />
            <span>刷新队列</span>
          </Button>
        </header>

        {error && (
          <p className="flex items-center gap-2 rounded-xl border border-crimson/30 bg-crimson-soft px-4 py-2.5 text-xs text-crimson">
            <AlertCircle size={15} />
            <span>{error}</span>
          </p>
        )}

        {/* 维护概览指标 */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-line bg-surface p-4">
            <BookOpenText size={17} className="text-teal-archive" />
            <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-ink">
              {overview?.works.length ?? 0}
            </div>
            <div className="text-xs text-ink-muted">维护作品</div>
          </div>
          <div className="rounded-xl border border-line bg-surface p-4">
            <Wrench size={17} className="text-indigo-archive" />
            <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-ink">
              {overview?.editions.length ?? 0}
            </div>
            <div className="text-xs text-ink-muted">维护版本</div>
          </div>
          <div className="rounded-xl border border-line bg-surface p-4">
            <MessageSquareText size={17} className="text-amber-archive" />
            <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-ink">
              {overview?.open_feedback ?? 0}
            </div>
            <div className="text-xs text-ink-muted">待处理反馈</div>
          </div>
          {overview?.is_super_admin && (
            <div className="rounded-xl border border-teal-archive/30 bg-teal-soft/45 p-4">
              <ShieldCheck size={17} className="text-teal-archive" />
              <div className="mt-2 font-serif text-xl font-bold text-teal-archive">
                全局治理
              </div>
              <div className="text-xs text-ink-muted">超级管理员权限</div>
            </div>
          )}
        </section>

        {/* 问题单队列 + 处理区 */}
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-[360px_minmax(0,1fr)] items-start">
          <aside className="rounded-2xl border border-line bg-surface overflow-hidden">
            <div className="flex items-center justify-between border-b border-line bg-paper/70 px-4 py-3">
              <div className="flex items-center gap-2">
                <CircleDot size={15} className="text-teal-archive" />
                <strong className="text-sm font-bold text-ink">反馈队列</strong>
              </div>
              <span className="font-mono text-xs text-ink-subtle">
                {feedback.length} 条
              </span>
            </div>

            <div className="max-h-[560px] overflow-y-auto divide-y divide-line">
              {feedback.map((item) => {
                const active = selected?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelected(item);
                      setResolution(item.resolution);
                      setChangeSummary("");
                    }}
                    className={cn(
                      "flex w-full flex-col gap-1.5 px-4 py-3.5 text-left transition-colors cursor-pointer",
                      active
                        ? "bg-teal-soft/55"
                        : "hover:bg-paper-muted/60",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted">
                        {item.status === "open" ? (
                          <CircleDot size={12} className="text-amber-archive" />
                        ) : (
                          <CheckCircle2 size={12} className="text-teal-archive" />
                        )}
                        <span>
                          {labelOf(FEEDBACK_ENTITY_LABELS, item.entity_type)} ·{" "}
                          {item.chapter ? `第 ${item.chapter} 章` : "全局"}
                        </span>
                      </span>
                      <Badge tone={feedbackStatusTone(item.status)}>
                        {labelOf(FEEDBACK_STATUS_LABELS, item.status)}
                      </Badge>
                    </div>
                    <strong className="line-clamp-2 text-xs font-semibold text-ink">
                      {item.content}
                    </strong>
                    <small className="text-[11px] text-ink-subtle">
                      {item.same_issue_count} 人遇到 · {item.reporter_name}
                    </small>
                  </button>
                );
              })}

              {feedback.length === 0 && (
                <div className="p-6 text-center text-xs text-ink-muted">
                  当前没有待处理或历史反馈任务。
                </div>
              )}
            </div>
          </aside>

          <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
            {!selected ? (
              <EmptyState
                icon={<Wrench size={20} />}
                title="选择一条反馈开始处理"
                description="点击左侧列表中的任意问题单，查看详情并提交修正说明。"
                className="border-0 bg-transparent py-14"
              />
            ) : (
              <div className="space-y-5">
                <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-subtle">
                      Feedback Issue
                    </p>
                    <h2 className="mt-1 font-serif text-xl font-bold text-ink">
                      {labelOf(FEEDBACK_ENTITY_LABELS, selected.entity_type)}反馈
                    </h2>
                  </div>
                  <Badge tone={feedbackStatusTone(selected.status)}>
                    {labelOf(FEEDBACK_STATUS_LABELS, selected.status)}
                  </Badge>
                </header>

                <blockquote className="rounded-xl border-l-3 border-teal-archive bg-paper px-4 py-3 text-sm leading-relaxed text-ink">
                  {selected.content}
                </blockquote>

                <dl className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-paper/60 p-3.5 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-[11px] text-ink-subtle">反馈提交者</dt>
                    <dd className="mt-0.5 font-semibold text-ink">
                      {selected.reporter_name}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-ink-subtle">当前处理人</dt>
                    <dd className="mt-0.5 font-semibold text-ink">
                      {selected.assignee_name}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-ink-subtle">范围</dt>
                    <dd className="mt-0.5 font-semibold text-ink">
                      {selected.chapter ? `第 ${selected.chapter} 章以内` : "全局"}
                    </dd>
                  </div>
                </dl>

                <div className="space-y-3">
                  <label className="block space-y-1.5 text-xs">
                    <span className="font-semibold text-ink">处理说明</span>
                    <textarea
                      rows={4}
                      value={resolution}
                      onChange={(event) => setResolution(event.target.value)}
                      placeholder="说明如何修复该问题，或为什么关闭/标记重复…"
                      className="w-full rounded-xl border border-line bg-paper/50 p-3 text-sm text-ink placeholder:text-ink-subtle focus:border-teal-archive focus:bg-surface focus:outline-none"
                    />
                  </label>

                  <label className="block space-y-1.5 text-xs">
                    <span className="font-semibold text-ink">
                      档案修改摘要（选填）
                    </span>
                    <input
                      value={changeSummary}
                      onChange={(event) => setChangeSummary(event.target.value)}
                      placeholder="填写后会作为本次修正的版本记录摘要"
                      className="h-10 w-full rounded-xl border border-line bg-paper/50 px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-teal-archive focus:bg-surface focus:outline-none"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={saving}
                    onClick={() => void resolve("duplicate")}
                  >
                    标记重复
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={saving}
                    onClick={() => void resolve("closed")}
                  >
                    说明后关闭
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={saving || !resolution.trim()}
                    onClick={() => void resolve("resolved")}
                  >
                    {saving ? (
                      <LoaderCircle size={14} className="animate-spin" />
                    ) : (
                      <CheckCircle2 size={14} />
                    )}
                    <span>修正并完成</span>
                  </Button>
                </div>

                {selected.resolution && (
                  <div className="flex items-start gap-2 rounded-xl border border-teal-archive/25 bg-teal-soft/45 px-3.5 py-2.5 text-xs text-ink">
                    <History
                      size={14}
                      className="mt-0.5 shrink-0 text-teal-archive"
                    />
                    <span>已有处理记录：{selected.resolution}</span>
                  </div>
                )}
              </div>
            )}
          </section>
        </section>
      </main>
    </div>
  );
}
