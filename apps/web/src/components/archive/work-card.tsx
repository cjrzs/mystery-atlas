"use client";

import Link from "next/link";
import {
  ArrowUpRight,
  BookMarked,
  Clock,
  Layers,
  MessageSquareWarning,
  Users,
  Wrench,
} from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import type { ArchiveWork } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatRelativeDate, labelOf, WORK_STATUS_LABELS } from "@/lib/labels";

const spineTones = [
  { bar: "bg-teal-archive", monogramBg: "bg-teal-soft text-teal-archive border-teal-archive/20" },
  { bar: "bg-crimson", monogramBg: "bg-crimson-soft text-crimson border-crimson/20" },
  { bar: "bg-indigo-archive", monogramBg: "bg-indigo-soft text-indigo-archive border-indigo-archive/20" },
  { bar: "bg-amber-archive", monogramBg: "bg-amber-soft text-amber-archive border-amber-archive/25" },
];

function statusTone(status: string): BadgeTone {
  if (status === "published" || status === "可用") return "teal";
  if (status === "analyzing" || status === "分析中") return "amber";
  if (status === "unavailable" || status === "暂无版本") return "crimson";
  return "neutral";
}

export function PublicWorkCard({
  work,
  index,
}: {
  work: ArchiveWork;
  index: number;
}) {
  const spine = spineTones[index % spineTones.length];
  const statusText = labelOf(WORK_STATUS_LABELS, work.status, work.status);
  const progress = Math.max(0, Math.min(100, Math.round(work.analysis_progress)));

  return (
    <Link
      href={`/works/${work.slug}`}
      className="group relative flex flex-col overflow-hidden rounded-xl border border-line bg-surface transition-all duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-md"
    >
      <div className={cn("h-1 w-full", spine.bar)} aria-hidden="true" />

      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <div className="flex items-start gap-3.5">
          <div
            aria-hidden="true"
            className={cn(
              "flex h-12 w-10 shrink-0 flex-col items-center justify-center rounded-md border font-serif text-lg font-bold shadow-2xs",
              spine.monogramBg,
            )}
          >
            {work.title.slice(0, 1)}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <h2 className="font-serif text-[17px] font-bold leading-snug text-ink transition-colors group-hover:text-teal-archive line-clamp-2">
                {work.title}
              </h2>
              <ArrowUpRight
                size={17}
                className="mt-0.5 shrink-0 text-ink-subtle transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-teal-archive"
              />
            </div>

            <p className="mt-1 truncate text-xs text-ink-muted">
              <span>{work.author || "作者待识别"}</span>
              {work.region ? <span> · {work.region}</span> : null}
              {work.year ? <span className="tabular-nums"> · {work.year}</span> : null}
            </p>
          </div>
        </div>

        {work.tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {work.tags.slice(0, 4).map((tag) => (
              <span
                key={tag}
                className="rounded border border-line bg-paper px-2 py-0.5 text-[11px] text-ink-muted"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-line/80 bg-paper/75 px-3 py-2 text-center">
          <div>
            <div className="font-mono text-sm font-bold tabular-nums text-ink">
              {work.cases}
            </div>
            <div className="mt-0.5 flex items-center justify-center gap-1 text-[10px] text-ink-subtle">
              <BookMarked size={11} />
              <span>案件</span>
            </div>
          </div>
          <div className="border-x border-line/80">
            <div className="font-mono text-sm font-bold tabular-nums text-ink">
              {work.people}
            </div>
            <div className="mt-0.5 flex items-center justify-center gap-1 text-[10px] text-ink-subtle">
              <Users size={11} />
              <span>人物</span>
            </div>
          </div>
          <div>
            <div className="font-mono text-sm font-bold tabular-nums text-ink">
              {work.clues}
            </div>
            <div className="mt-0.5 text-[10px] text-ink-subtle">线索</div>
          </div>
        </div>

        <div className="mt-4">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-ink-muted">AI 结构化分析</span>
            <span className="font-mono font-semibold tabular-nums text-ink">
              {progress}%
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-paper-muted">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-500",
                progress >= 100 ? "bg-teal-archive" : "bg-amber-archive",
              )}
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line/80 pt-3 text-[11px] text-ink-muted">
          <div className="flex items-center gap-1.5">
            <Badge tone={statusTone(work.status)}>{statusText}</Badge>
            <span className="inline-flex items-center gap-1 text-ink-subtle">
              <Layers size={11} />
              <span className="tabular-nums">{work.edition_count} 版</span>
            </span>
          </div>

          <div className="flex items-center gap-2.5 text-ink-subtle">
            {work.unresolved_feedback_count > 0 && (
              <span className="inline-flex items-center gap-1 text-amber-archive font-medium">
                <MessageSquareWarning size={11} />
                <span className="tabular-nums">{work.unresolved_feedback_count}</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1 truncate max-w-28" title={`维护者：${work.maintainer_name || "待接管"}`}>
              <Wrench size={11} />
              <span className="truncate">{work.maintainer_name || "待接管"}</span>
            </span>
            {work.updated_at && (
              <span className="hidden sm:inline-flex items-center gap-1">
                <Clock size={11} />
                <span>{formatRelativeDate(work.updated_at)}</span>
              </span>
            )}
          </div>
        </div>
      </div>
    </Link>
  );
}
