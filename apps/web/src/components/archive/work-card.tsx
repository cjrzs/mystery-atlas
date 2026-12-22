"use client";

import Link from "next/link";
import type { ReactNode } from "react";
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

/* 书封渐变：参考 Apple Books 的纯色渐变封面 */
export const coverTones = [
  "from-[#4f8cff] to-[#2a55d9]",
  "from-[#ff7a6b] to-[#d9365e]",
  "from-[#8d7bff] to-[#5a3fd6]",
  "from-[#ffb547] to-[#f0782e]",
  "from-[#3fd0b5] to-[#1d8f8a]",
  "from-[#6f7b8f] to-[#3a4252]",
];

function statusTone(status: string): BadgeTone {
  if (status === "published" || status === "可用") return "green";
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
  const cover = coverTones[index % coverTones.length];
  const statusText = labelOf(WORK_STATUS_LABELS, work.status, work.status);
  const progress = Math.max(0, Math.min(100, Math.round(work.analysis_progress)));

  return (
    <Link
      href={`/works/${work.slug}`}
      style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}
      className="group relative flex flex-col overflow-hidden rounded-2xl apple-card apple-card-hover animate-rise focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-archive/30"
    >
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-start gap-4">
          <BookCover title={work.title} tone={cover} />

          <div className="min-w-0 flex-1 pt-0.5">
            <div className="flex items-start justify-between gap-2">
              <h2 className="font-display text-[17px] font-semibold leading-snug text-ink line-clamp-2">
                {work.title}
              </h2>
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink/[0.05] text-ink-subtle transition-all duration-300 ease-spring group-hover:bg-teal-archive group-hover:text-white">
                <ArrowUpRight size={14} strokeWidth={2.4} />
              </span>
            </div>

            <p className="mt-1 truncate text-[13px] text-ink-muted">
              <span>{work.author || "作者待识别"}</span>
              {work.region ? <span> · {work.region}</span> : null}
              {work.year ? <span className="tabular-nums"> · {work.year}</span> : null}
            </p>

            {work.tags.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1">
                {work.tags.slice(0, 4).map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full bg-ink/[0.05] px-2 py-0.5 text-[11px] font-medium text-ink-muted"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-3 divide-x divide-line">
          <Stat icon={<BookMarked size={11} />} label="案件" value={work.cases} />
          <Stat icon={<Users size={11} />} label="人物" value={work.people} />
          <Stat label="线索" value={work.clues} />
        </div>

        <div className="mt-5">
          <div className="flex items-center justify-between text-[12px]">
            <span className="text-ink-muted">AI 结构化分析</span>
            <span className="font-semibold tabular-nums text-ink">{progress}%</span>
          </div>
          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-ink/[0.07]">
            <div
              className={cn(
                "h-full rounded-full transition-[width] duration-700 ease-out",
                progress >= 100 ? "bg-teal-archive" : "bg-amber-archive",
              )}
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3.5 text-[11px] text-ink-muted">
          <div className="flex items-center gap-2">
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

function Stat({
  icon,
  label,
  value,
}: {
  icon?: ReactNode;
  label: string;
  value: number;
}) {
  return (
    <div className="px-2 text-center first:pl-0 last:pr-0">
      <div className="font-display text-[22px] font-semibold leading-none tabular-nums tracking-tight text-ink">
        {value}
      </div>
      <div className="mt-1.5 flex items-center justify-center gap-1 text-[11px] text-ink-subtle">
        {icon}
        <span>{label}</span>
      </div>
    </div>
  );
}

/** 迷你书封：渐变底色 + 书脊阴影 + 顶部高光 */
export function BookCover({
  title,
  tone,
  className,
}: {
  title: string;
  tone: string;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "relative flex h-[76px] w-14 shrink-0 items-center justify-center overflow-hidden rounded-[6px] bg-gradient-to-br text-white",
        "shadow-[0_1px_2px_rgb(0_0_0/0.12),0_6px_16px_rgb(0_0_0/0.14)] transition-transform duration-500 ease-spring group-hover:-rotate-2 group-hover:scale-[1.04]",
        tone,
        className,
      )}
    >
      <span className="absolute inset-y-0 left-0 w-[5px] bg-gradient-to-r from-black/25 to-transparent" />
      <span className="absolute inset-y-0 left-[5px] w-px bg-white/20" />
      <span className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/20 to-transparent" />
      <span className="relative font-display text-[22px] font-semibold drop-shadow-[0_1px_1px_rgb(0_0_0/0.15)]">
        {title.slice(0, 1)}
      </span>
    </div>
  );
}
