"use client";

import { ArrowUpRight, BookOpen, Clock3, GitBranch, ListTree } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import type { ReaderBook, WorkbenchAnalysis } from "@/lib/api";
import { clueCategoryName, clueLifecycleName, graphStatusName } from "@/lib/graph-labels";

function evidenceStatusTone(status: string): BadgeTone {
  if (status === "confirmed") return "teal";
  if (status === "disputed") return "crimson";
  if (status === "inferred") return "amber";
  return "neutral";
}

export function TimelineView({
  items,
  detail,
  onJumpChapter,
}: {
  items: WorkbenchAnalysis["timeline"];
  detail: string;
  onJumpChapter: (chapter: number) => void;
}) {
  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="mb-5">
        <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-teal-archive font-semibold">
          Dual Timeline
        </span>
        <h2 className="mt-1 font-serif text-xl font-bold text-ink">
          双时间轴：案情发生与叙事揭示
        </h2>
      </div>

      {items.length > 0 ? (
        <div className="relative space-y-3 pl-5 before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-px before:bg-line-strong">
          {items.map((item, index) => (
            <article
              key={`${item.chapter}-${item.sequence}-${index}`}
              className="relative rounded-xl border border-line bg-surface p-4 transition-colors hover:border-line-strong"
            >
              <span
                aria-hidden="true"
                className="absolute -left-[21px] top-5 h-3 w-3 rounded-full border-2 border-teal-archive bg-surface"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="teal">
                    {item.story_time || `事件 #${item.sequence}`}
                  </Badge>
                  {item.narrative_time && (
                    <span className="text-[11px] text-ink-muted">
                      叙事：{item.narrative_time}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onJumpChapter(item.chapter)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-teal-archive hover:bg-teal-soft cursor-pointer"
                >
                  <span>第 {item.chapter} 章</span>
                  <ArrowUpRight size={12} />
                </button>
              </div>
              <p className="mt-2.5 text-sm leading-relaxed text-ink">
                {item.summary}
              </p>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<Clock3 size={20} />}
          title="暂无时间线事件"
          description={detail}
        />
      )}
    </div>
  );
}

export function ChapterView({
  items,
  book,
  detail,
  onJumpChapter,
}: {
  items: WorkbenchAnalysis["chapters"];
  book: ReaderBook | null;
  detail: string;
  onJumpChapter: (chapter: number) => void;
}) {
  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="mb-5">
        <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-teal-archive font-semibold">
          Chapter Snapshots
        </span>
        <h2 className="mt-1 font-serif text-xl font-bold text-ink">
          章节认知快照：读到这里我们知道了什么
        </h2>
      </div>

      {items.length > 0 ? (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          {items.map((item) => {
            const title =
              book?.chapters.find((chapter) => chapter.number === item.chapter)
                ?.title ?? `第 ${item.chapter} 章`;
            return (
              <article
                key={item.chapter}
                className="flex flex-col justify-between rounded-xl border border-line bg-surface p-4 transition-all hover:border-line-strong hover:shadow-xs"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold tracking-wider text-teal-archive">
                      CH. {String(item.chapter).padStart(2, "0")}
                    </span>
                    <button
                      type="button"
                      onClick={() => onJumpChapter(item.chapter)}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-ink-muted hover:bg-paper-muted hover:text-teal-archive cursor-pointer"
                    >
                      <BookOpen size={12} />
                      <span>跳转本章</span>
                    </button>
                  </div>
                  <h3 className="mt-1.5 font-serif text-base font-bold text-ink">
                    {title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-ink-muted">
                    {item.summary}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState
          icon={<ListTree size={20} />}
          title="暂无章节快照"
          description={detail}
        />
      )}
    </div>
  );
}

export function ClueView({
  items,
  detail,
  onJumpChapter,
}: {
  items: WorkbenchAnalysis["evidence"];
  detail: string;
  onJumpChapter: (chapter: number) => void;
}) {
  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="mb-5">
        <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-teal-archive font-semibold">
          Clue Board
        </span>
        <h2 className="mt-1 font-serif text-xl font-bold text-ink">
          线索板：证物、证词与推论回收
        </h2>
      </div>

      {items.length > 0 ? (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          {items.map((item) => {
            const categoryLabel = clueCategoryName(item.clue_category || item.source_type);
            const stageLabel = clueLifecycleName(item.lifecycle_stage);
            const history = item.lifecycle_history ?? [];
            const relatedPeople = item.related_people ?? [];
            return (
              <article
                key={item.id}
                className="flex flex-col justify-between rounded-xl border border-line bg-surface p-4 transition-all hover:border-line-strong hover:shadow-xs"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onJumpChapter(item.first_chapter)}
                        className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-teal-archive hover:underline cursor-pointer"
                      >
                        <span>第 {item.first_chapter} 章</span>
                        <ArrowUpRight size={12} />
                      </button>
                      <Badge tone="neutral">{categoryLabel}</Badge>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {stageLabel && (
                        <span className="text-[11px] font-medium text-ink-subtle">
                          {stageLabel}
                        </span>
                      )}
                      <Badge tone={evidenceStatusTone(item.status)}>
                        {graphStatusName(item.status)}
                      </Badge>
                    </div>
                  </div>
                  <h3 className="mt-2 font-serif text-base font-bold text-ink">
                    {item.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                    {item.summary}
                  </p>
                  {item.reasoning_value && (
                    <p className="mt-2 rounded-lg bg-teal-soft/45 px-2.5 py-1.5 text-[11px] leading-relaxed text-ink">
                      <span className="font-semibold text-teal-archive">推理价值：</span>
                      {item.reasoning_value}
                    </p>
                  )}
                  {history.length > 1 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1 text-[11px] text-ink-subtle">
                      {history.map((step, index) => (
                        <span
                          key={`${step.chapter}-${step.stage}-${index}`}
                          className="inline-flex items-center gap-1"
                        >
                          {index > 0 && <span>→</span>}
                          <span>
                            第 {step.chapter} 章{clueLifecycleName(step.stage)}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                  {item.excerpt && (
                    <blockquote className="mt-3 rounded-lg border-l-2 border-teal-archive/50 bg-paper px-3 py-2 text-[11px] leading-relaxed text-ink-muted">
                      “{item.excerpt}”
                    </blockquote>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-2 text-[11px] text-ink-subtle">
                  <span>线索类型：{categoryLabel}</span>
                  {relatedPeople.length > 0 && (
                    <span className="truncate">
                      关联人物：{relatedPeople.join("、")}
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState
          icon={<GitBranch size={20} />}
          title="暂无线索记录"
          description={detail}
        />
      )}
    </div>
  );
}
