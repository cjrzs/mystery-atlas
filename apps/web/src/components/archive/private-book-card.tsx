"use client";

import Link from "next/link";
import { ArrowUpRight, BookOpen, LockKeyhole, Trash2, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { LibraryItem } from "@/lib/api";
import { formatRelativeDate } from "@/lib/labels";

export function privateItemHref(item: LibraryItem): string {
  return item.kind === "private_upload"
    ? `/library/${item.id}`
    : `/works/${item.work_slug}`;
}

export function privateSourceLabel(item: LibraryItem): string {
  if (item.kind === "private_upload") return "私密上传";
  if (item.kind === "public_owner") return "我维护的公共档案";
  return "公共阅读记录";
}

export function PrivateBookCard({
  item,
  onRequestDelete,
}: {
  item: LibraryItem;
  onRequestDelete: (item: LibraryItem) => void;
}) {
  const href = privateItemHref(item);
  const readPct = Math.max(0, Math.min(100, Math.round(item.progress * 100)));
  const analysisPct = Math.max(0, Math.min(100, Math.round(item.analysis_progress)));

  return (
    <article className="group relative flex flex-col justify-between overflow-hidden rounded-2xl apple-card apple-card-hover animate-rise p-5">
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={item.visibility === "public" ? "teal" : "amber"}>
              {item.visibility === "public" ? (
                <>
                  <Users size={11} />
                  <span>公共档案</span>
                </>
              ) : (
                <>
                  <LockKeyhole size={11} />
                  <span>私密档案</span>
                </>
              )}
            </Badge>
            <span className="text-[11px] text-ink-subtle">
              {privateSourceLabel(item)}
            </span>
          </div>

          <button
            type="button"
            onClick={() => onRequestDelete(item)}
            title={item.kind === "private_upload" ? "删除私密上传书籍" : "移出私人阅读记录"}
            aria-label={`删除 ${item.title}`}
            className="flex h-7 w-7 items-center justify-center rounded-full text-ink-subtle opacity-0 transition-all duration-200 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-crimson/10 hover:text-crimson cursor-pointer max-md:opacity-100"
          >
            <Trash2 size={14} />
          </button>
        </div>

        <Link href={href} className="mt-3 block">
          <h2 className="font-display text-[17px] font-semibold leading-snug text-ink transition-colors group-hover:text-teal-archive line-clamp-2">
            {item.title}
          </h2>
          <p className="mt-1 truncate text-[13px] text-ink-muted">
            {item.author || "作者待识别"}
          </p>
        </Link>

        {item.tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {item.tags.slice(0, 4).map((tag) => (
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

      <div className="mt-5 pt-3.5 border-t border-line">
        <div className="flex items-center justify-between text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-ink">
            <BookOpen size={13} className="text-teal-archive" />
            <span className="tabular-nums">读至第 {item.current_chapter} 章</span>
          </span>
          <span className="text-xs font-semibold tabular-nums text-teal-archive">
            {readPct}%
          </span>
        </div>

        <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-ink/[0.07]">
          <div
            className="h-full rounded-full bg-teal-archive transition-[width] duration-700 ease-out"
            style={{ width: `${readPct}%` }}
          />
        </div>

        <div className="mt-3 flex items-center justify-between text-[11px] text-ink-subtle">
          <span className="tabular-nums">
            AI 分析 {analysisPct}% · {formatRelativeDate(item.updated_at)}
          </span>
          <Link
            href={href}
            className="inline-flex items-center gap-0.5 font-medium text-teal-archive hover:underline underline-offset-2"
          >
            <span>继续阅读</span>
            <ArrowUpRight size={13} />
          </Link>
        </div>
      </div>
    </article>
  );
}
