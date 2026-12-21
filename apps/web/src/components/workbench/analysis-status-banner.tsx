"use client";

import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  LoaderCircle,
  RotateCw,
} from "lucide-react";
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
  const progress = Math.max(
    0,
    Math.min(100, Math.round(analysis?.progress ?? 0)),
  );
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
        "shrink-0 border-b border-line px-4 py-2.5 text-xs transition-colors",
        isFailed
          ? "bg-crimson-soft/55"
          : isRunning
            ? "bg-amber-soft/45"
            : "bg-surface/80",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isRunning ? (
            <LoaderCircle
              size={14}
              className="shrink-0 animate-spin text-amber-archive"
            />
          ) : isFailed ? (
            <AlertCircle size={14} className="shrink-0 text-crimson" />
          ) : isCompleted ? (
            <CheckCircle2 size={14} className="shrink-0 text-teal-archive" />
          ) : null}
          <span className="font-semibold text-ink">{statusText}</span>
          <span className="hidden sm:inline text-ink-subtle">·</span>
          <span className="hidden sm:inline truncate text-[11px] text-ink-muted">
            {stageText}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {isCompleted && analysis?.engine?.version && (
            <span
              className="text-[11px] text-ink-muted"
              title={analysis.engine.reading_model}
            >
              AI {analysis.engine.version}
              {analysis.engine.elapsed_ms != null &&
                ` · ${Math.round(analysis.engine.elapsed_ms / 1000)} 秒`}
              {analysis.engine.estimated_cny != null &&
                ` · 约 ¥${analysis.engine.estimated_cny.toFixed(2)}`}
            </span>
          )}
          {analysis?.can_reanalyze && (
            <button
              type="button"
              disabled={retrying}
              className="cursor-pointer rounded-md border border-teal-archive/30 px-2 py-1 text-teal-archive hover:bg-teal-soft"
              onClick={() => {
                if (
                  window.confirm(
                    "使用当前模型从头分析整本书？这会产生模型费用。新报告成功保存后将替换当前档案。",
                  )
                )
                  onRetry();
              }}
            >
              {retrying ? "提交中…" : "重新分析"}
            </button>
          )}
          {analysis?.status === "waiting_structure_review" &&
            analysis.can_manage_retry && (
              <Link
                href="/library/import"
                className="rounded-md border border-amber-archive/35 bg-surface px-2.5 py-1 text-[11px] font-semibold text-amber-archive hover:bg-amber-soft"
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
                className="inline-flex items-center gap-1 rounded-md border border-crimson/35 bg-surface px-2.5 py-1 text-[11px] font-semibold text-crimson hover:bg-crimson hover:text-white disabled:opacity-50 cursor-pointer"
              >
                <RotateCw
                  size={12}
                  className={retrying ? "animate-spin" : ""}
                />
                <span>{retrying ? "正在重新分析…" : "重新分析"}</span>
              </button>
            )}
          <strong className="font-mono text-xs tabular-nums text-ink">
            {progress}%
          </strong>
        </div>
      </div>

      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-paper-muted">
        <div
          className={cn(
            "h-full rounded-full transition-all duration-500",
            isFailed
              ? "bg-crimson"
              : isCompleted
                ? "bg-teal-archive"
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
