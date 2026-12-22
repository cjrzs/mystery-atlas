"use client";

import Link from "next/link";
import { AlertCircle, CheckCircle2, LoaderCircle, RotateCw } from "lucide-react";
import type { WorkbenchAnalysis } from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  ANALYSIS_STAGE_LABELS,
  ANALYSIS_STATUS_LABELS,
  labelOf,
} from "@/lib/labels";
import type { LoadState } from "./utils";

export function AnalysisStatusBanner({
  analysis,
  state,
  retrying,
  onRetry,
}: {
  analysis: WorkbenchAnalysis | null;
  state: LoadState;
  retrying: boolean;
  onRetry: () => void;
}) {
  const progress = Math.max(0, Math.min(100, Math.round(analysis?.progress ?? 0)));
  const statusText =
    state === "loading"
      ? "正在读取分析状态…"
      : labelOf(ANALYSIS_STATUS_LABELS, analysis?.status, "尚未开始");
  const stageText = labelOf(
    ANALYSIS_STAGE_LABELS,
    analysis?.stage,
    "等待任务信息",
  );

  const isRunning =
    analysis?.status === "running" || analysis?.status === "queued";
  const isFailed =
    analysis?.status === "failed" ||
    analysis?.status === "waiting_configuration";
  const isCompleted =
    analysis?.status === "completed" || analysis?.status === "ready";

  return (
    <div
      aria-live="polite"
      className={cn(
        "mx-3 mb-2 shrink-0 rounded-2xl px-4 py-2.5 text-[12px] transition-colors duration-300",
        isFailed
          ? "bg-crimson-soft"
          : isRunning
            ? "bg-amber-soft"
            : "apple-card",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isRunning ? (
            <LoaderCircle size={14} className="shrink-0 animate-spin text-amber-archive" />
          ) : isFailed ? (
            <AlertCircle size={14} className="shrink-0 text-crimson" />
          ) : isCompleted ? (
            <CheckCircle2 size={14} className="shrink-0 text-green-archive" />
          ) : null}
          <span className="font-semibold text-ink">{statusText}</span>
          <span className="hidden sm:inline text-ink-subtle">·</span>
          <span className="hidden sm:inline truncate text-[11px] text-ink-muted">
            {stageText}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {analysis?.status === "waiting_structure_review" &&
            analysis.can_manage_retry && (
              <Link
                href="/library/import"
                className="rounded-full bg-amber-archive/12 px-3 py-1 text-[12px] font-medium text-amber-archive transition-colors hover:bg-amber-archive/20"
              >
                复核章节结构
              </Link>
            )}
          {(analysis?.status === "failed" ||
            analysis?.status === "waiting_configuration") &&
            analysis?.can_manage_retry &&
            analysis.job_id && (
              <button
                type="button"
                disabled={retrying}
                onClick={onRetry}
                className="inline-flex items-center gap-1 rounded-full bg-crimson/10 px-3 py-1 text-[12px] font-medium text-crimson transition-colors hover:bg-crimson hover:text-white disabled:opacity-50 cursor-pointer"
              >
                <RotateCw size={12} className={retrying ? "animate-spin" : ""} />
                <span>{retrying ? "正在重新分析…" : "重新分析"}</span>
              </button>
            )}
          <strong className="text-xs tabular-nums text-ink">
            {progress}%
          </strong>
        </div>
      </div>

      <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-ink/[0.07]">
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-700 ease-out",
            isFailed
              ? "bg-crimson"
              : isCompleted
                ? "bg-green-archive"
                : "bg-amber-archive",
          )}
          style={{ width: `${progress}%` }}
        />
      </div>

      {analysis?.stage_detail &&
        (analysis.status === "running" || analysis.status === "failed") && (
          <p className="mt-1.5 text-[11px] text-ink-muted leading-snug">
            {analysis.stage_detail}
            {analysis.current_call_id ? ` · ${analysis.current_call_id}` : ""}
            {analysis.response_chars > 0
              ? ` · 已接收 ${analysis.response_chars.toLocaleString()} 字符`
              : ""}
            {analysis.content_idle_seconds > 0
              ? ` · ${analysis.content_idle_seconds} 秒无新增内容`
              : ""}
          </p>
        )}

      {analysis?.retry_hint && (
        <p className="mt-1 text-[11px] font-medium text-amber-archive">
          {analysis.retry_hint}
        </p>
      )}
    </div>
  );
}
