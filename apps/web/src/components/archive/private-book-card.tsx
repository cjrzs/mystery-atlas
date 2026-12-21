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
    <article className="group relative flex flex-col justify-between overflow-hidden rounded-xl border border-line bg-surface p-4 sm:p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-md">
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
            className="rounded-md p-1.5 text-ink-subtle opacity-70 transition-colors hover:bg-crimson-soft hover:text-crimson hover:opacity-100 cursor-pointer"
          >
            <Trash2 size={14} />
          </button>
        </div>

        <Link href={href} className="mt-3 block">
          <h2 className="font-serif text-[17px] font-bold leading-snug text-ink transition-colors group-hover:text-teal-archive line-clamp-2">
            {item.title}
          </h2>
          <p className="mt-1 truncate text-xs text-ink-muted">
            {item.author || "作者待识别"}
          </p>
        </Link>

        {item.tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {item.tags.slice(0, 4).map((tag) => (
              <span
                key={tag}
                className="rounded border border-line bg-paper px-2 py-0.5 text-[11px] text-ink-muted"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="mt-4 pt-3 border-t border-line/80">
        <div className="flex items-center justify-between text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-ink">
            <BookOpen size={13} className="text-teal-archive" />
            <span className="tabular-nums">读至第 {item.current_chapter} 章</span>
          </span>
          <span className="font-mono text-xs font-semibold tabular-nums text-teal-archive">
            {readPct}%
          </span>
        </div>

        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-paper-muted">
          <div
            className="h-full rounded-full bg-teal-archive transition-all duration-300"
            style={{ width: `${readPct}%` }}
          />
        </div>

        <div className="mt-3 flex items-center justify-between text-[11px] text-ink-subtle">
          <span className="tabular-nums">
            AI 分析 {analysisPct}% · {formatRelativeDate(item.updated_at)}
          </span>
          <Link
            href={href}
            className="inline-flex items-center gap-1 font-semibold text-teal-archive hover:text-teal-deep"
          >
            <span>继续阅读</span>
            <ArrowUpRight size={13} />
          </Link>
        </div>
      </div>
    </article>
  );
}
