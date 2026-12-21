"use client";

import type { FormEvent } from "react";
import {
  ArrowUpRight,
  Bot,
  FileCheck2,
  GitBranch,
  PanelRightClose,
  Send,
  Sparkles,
  UserRound,
} from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import type {
  GraphEdge,
  GraphNode,
  ReaderBook,
  WorkbenchAnalysis,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { graphStatusName, relationKindName } from "@/lib/graph-labels";
import { CHARACTER_GROUP_LABELS, labelOf } from "@/lib/labels";
import {
  analysisEmptyDetail,
  type InspectorTab,
  type Selection,
} from "./utils";

function groupAvatarTone(group: string): string {
  switch (group) {
    case "investigator":
      return "bg-teal-soft text-teal-archive border-teal-archive/25";
    case "victim":
      return "bg-crimson-soft text-crimson border-crimson/25";
    case "family":
      return "bg-indigo-soft text-indigo-archive border-indigo-archive/25";
    case "staff":
      return "bg-amber-soft text-amber-archive border-amber-archive/25";
    case "outsider":
      return "bg-violet-soft text-violet-archive border-violet-archive/25";
    default:
      return "bg-paper-muted text-ink border-line";
  }
}

function groupBadgeTone(group: string): BadgeTone {
  switch (group) {
    case "investigator":
      return "teal";
    case "victim":
      return "crimson";
    case "family":
      return "indigo";
    case "staff":
      return "amber";
    case "outsider":
      return "violet";
    default:
      return "neutral";
  }
}

function statusBadgeTone(status: string): BadgeTone {
  if (status === "confirmed") return "teal";
  if (status === "disputed") return "crimson";
  if (status === "inferred") return "amber";
  return "neutral";
}

type InspectorPanelProps = {
  tab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  onClose: () => void;
  analysis: WorkbenchAnalysis | null;
  readerBook: ReaderBook | null;
  chapter: number;
  selectedCharacter: GraphNode | undefined;
  selectedRelation: GraphEdge | undefined;
  visibleEvidence: WorkbenchAnalysis["evidence"];
  onSelectEntity: (selection: Selection) => void;
  onJumpChapter: (chapter: number) => void;
  question: string;
  onQuestionChange: (value: string) => void;
  messages: { role: "user" | "assistant"; text: string }[];
  onAskAssistant: (event: FormEvent) => void;
  className?: string;
};

export function InspectorPanel({
  tab,
  onTabChange,
  onClose,
  analysis,
  readerBook,
  chapter,
  selectedCharacter,
  selectedRelation,
  visibleEvidence,
  onSelectEntity,
  onJumpChapter,
  question,
  onQuestionChange,
  messages,
  onAskAssistant,
  className,
}: InspectorPanelProps) {
  return (
    <aside
      aria-label="分析面板"
      className={cn(
        "flex h-full min-h-0 flex-col border-l border-line bg-surface overflow-hidden",
        className,
      )}
    >
      {/* 顶部页签 */}
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line bg-paper/65 px-2.5">
        <button
          type="button"
          onClick={() => onTabChange("details")}
          className={cn(
            "rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer",
            tab === "details"
              ? "bg-surface text-ink shadow-2xs border border-line"
              : "text-ink-muted hover:text-ink",
          )}
        >
          详情
        </button>
        <button
          type="button"
          onClick={() => onTabChange("evidence")}
          className={cn(
            "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer",
            tab === "evidence"
              ? "bg-surface text-ink shadow-2xs border border-line"
              : "text-ink-muted hover:text-ink",
          )}
        >
          <span>证据</span>
          <span className="rounded-full bg-paper-muted px-1.5 font-mono text-[10px] tabular-nums text-ink-muted">
            {visibleEvidence.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => onTabChange("assistant")}
          className={cn(
            "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer",
            tab === "assistant"
              ? "bg-teal-soft text-teal-archive border border-teal-archive/20"
              : "text-ink-muted hover:text-ink",
          )}
        >
          <Sparkles size={12} />
          <span>助手</span>
        </button>

        <div className="flex-1" />

        <button
          type="button"
          onClick={onClose}
          title="收起分析面板"
          aria-label="收起分析面板"
          className="hidden md:flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-paper-muted hover:text-ink cursor-pointer"
        >
          <PanelRightClose size={15} />
        </button>
      </div>

      {/* 详情页签 */}
      {tab === "details" && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {selectedCharacter && analysis ? (
            <CharacterDetails
              character={selectedCharacter}
              edges={analysis.graph.edges}
              nodes={analysis.graph.nodes}
              chapter={chapter}
              onSelectCharacter={(id) => onSelectEntity({ type: "node", id })}
              onSelectRelation={(id) => onSelectEntity({ type: "edge", id })}
              onJumpChapter={onJumpChapter}
            />
          ) : selectedRelation && analysis ? (
            <RelationDetails
              relation={selectedRelation}
              nodes={analysis.graph.nodes}
              onSelectCharacter={(id) => onSelectEntity({ type: "node", id })}
              onJumpChapter={onJumpChapter}
            />
          ) : (
            <EmptyState
              icon={<UserRound size={18} />}
              title="暂无选中对象"
              description={analysisEmptyDetail(analysis)}
              className="py-10"
            />
          )}
        </div>
      )}

      {/* 证据清单页签 */}
      {tab === "evidence" && (
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-teal-archive">
            <FileCheck2 size={14} />
            <span>截至第 {chapter} 章可见证据</span>
          </div>

          {visibleEvidence.length > 0 ? (
            <div className="space-y-2.5">
              {visibleEvidence.map((evidence) => (
                <button
                  key={evidence.id}
                  type="button"
                  onClick={() => onJumpChapter(evidence.first_chapter)}
                  className="w-full rounded-xl border border-line bg-paper/55 p-3 text-left transition-all hover:border-teal-archive/40 hover:bg-surface cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone={statusBadgeTone(evidence.status)}>
                      {graphStatusName(evidence.status)}
                    </Badge>
                    <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-ink-subtle">
                      第 {evidence.first_chapter} 章 · {evidence.source_type}
                      <ArrowUpRight size={11} />
                    </span>
                  </div>
                  <div className="mt-2 font-serif text-sm font-bold text-ink">
                    {evidence.title}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                    {evidence.summary}
                  </p>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<FileCheck2 size={18} />}
              title="暂无证据"
              description={analysisEmptyDetail(analysis)}
              className="py-10"
            />
          )}
        </div>
      )}

      {/* 防剧透助手页签 */}
      {tab === "assistant" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2.5 border-b border-line bg-teal-soft/45 px-4 py-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-teal-archive text-white">
              <Bot size={15} />
            </span>
            <div className="min-w-0 leading-tight">
              <div className="truncate text-xs font-bold text-ink">
                {readerBook?.work_title ?? "本书"}助手
              </div>
              <div className="mt-0.5 text-[11px] text-ink-muted">
                只使用第 1 至 {chapter} 章的结构化数据
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
            {messages.length === 0 && (
              <div className="rounded-xl border border-line bg-paper/75 p-3 text-xs leading-relaxed text-ink-muted">
                你可以随时询问截至第{" "}
                <strong className="text-ink">{chapter}</strong>{" "}
                章的人物关系、疑点或线索；回答仅基于本书当前已生成的结构化证据。
              </div>
            )}
            {messages.map((message, index) => (
              <div
                key={`${message.role}-${index}`}
                className={cn(
                  "rounded-xl px-3.5 py-2.5 text-xs leading-relaxed",
                  message.role === "user"
                    ? "ml-6 bg-ink text-paper"
                    : "mr-4 border border-line bg-paper/75 text-ink",
                )}
              >
                {message.text}
              </div>
            ))}
          </div>

          <form
            onSubmit={onAskAssistant}
            className="flex items-center gap-2 border-t border-line bg-paper/60 p-3"
          >
            <input
              value={question}
              disabled={!readerBook}
              onChange={(event) => onQuestionChange(event.target.value)}
              placeholder="询问人物关系、线索或矛盾…"
              className="h-9 flex-1 rounded-lg border border-line bg-surface px-3 text-xs text-ink placeholder:text-ink-subtle focus:border-teal-archive focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!readerBook || !question.trim()}
              aria-label="发送问题"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-archive text-white hover:bg-teal-deep disabled:opacity-45 cursor-pointer"
            >
              <Send size={14} />
            </button>
          </form>
        </div>
      )}

      {/* 底部快捷切助手栏 */}
      {tab !== "assistant" && (
        <button
          type="button"
          onClick={() => onTabChange("assistant")}
          className="flex h-10 shrink-0 items-center justify-between border-t border-line bg-paper/70 px-4 text-xs font-medium text-teal-archive transition-colors hover:bg-teal-soft/55 cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Sparkles size={14} />
            <span>询问本书助手</span>
          </span>
          <span className="font-mono text-[10px] text-ink-subtle">
            第 {chapter} 章内
          </span>
        </button>
      )}
    </aside>
  );
}

function CharacterDetails({
  character,
  edges,
  nodes,
  chapter,
  onSelectCharacter,
  onSelectRelation,
  onJumpChapter,
}: {
  character: GraphNode;
  edges: GraphEdge[];
  nodes: GraphNode[];
  chapter: number;
  onSelectCharacter: (id: string) => void;
  onSelectRelation: (id: string) => void;
  onJumpChapter: (chapter: number) => void;
}) {
  const related = edges.filter(
    (relation) =>
      relation.first_chapter <= chapter &&
      (relation.source === character.id || relation.target === character.id),
  );
  const names = new Map(nodes.map((item) => [item.id, item.name]));

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <div
          className={cn(
            "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border font-serif text-lg font-bold",
            groupAvatarTone(character.group),
          )}
        >
          {character.name.slice(0, 1)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={groupBadgeTone(character.group)}>
              {labelOf(
                CHARACTER_GROUP_LABELS,
                character.group,
                character.role || "人物",
              )}
            </Badge>
            <button
              type="button"
              onClick={() => onJumpChapter(character.first_chapter)}
              className="text-[11px] font-mono text-ink-subtle hover:text-teal-archive cursor-pointer"
            >
              引自第 {character.first_chapter} 章
            </button>
          </div>
          <h2 className="mt-1 font-serif text-lg font-bold text-ink">
            {character.name}
          </h2>
          {character.role && (
            <p className="text-xs text-ink-muted">{character.role}</p>
          )}
        </div>
      </div>

      <p className="whitespace-pre-line rounded-xl border border-line bg-paper/65 p-3 text-xs leading-relaxed text-ink">
        {character.description || "暂无详细描述。"}
        {character.aliases?.length > 0 && (
          <span className="block mt-2">
            别名 · {character.aliases.join("、")}
          </span>
        )}
        {character.status && (
          <span
            className={cn(
              "block mt-2 font-semibold",
              character.status === "uncertain"
                ? "text-crimson"
                : "text-teal-archive",
            )}
          >
            {character.status === "uncertain"
              ? "证据不足"
              : graphStatusName(character.status)}
          </span>
        )}
      </p>

      {character.quotes?.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-xs font-bold text-ink">原文依据</h3>
          {character.quotes.map((quote, index) => (
            <button
              key={index}
              onClick={() => onJumpChapter(quote.chapter)}
              className="block w-full cursor-pointer border-l-2 border-amber-archive/50 pl-3 text-left text-xs leading-relaxed text-ink-muted hover:text-teal-archive"
            >
              {quote.excerpt}
              <span className="block text-[11px] text-teal-archive">
                阅读第 {quote.chapter} 章
                {quote.page ? " · 第 " + quote.page + " 页" : ""} ↗
              </span>
            </button>
          ))}
        </section>
      )}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold text-ink">直接关联</h3>
          <span className="font-mono text-[11px] text-ink-subtle">
            {related.length} 条
          </span>
        </div>

        {related.length === 0 ? (
          <p className="text-xs text-ink-subtle">
            截至第 {chapter} 章尚未建立直接关联。
          </p>
        ) : (
          <div className="space-y-1.5">
            {related.map((relation) => {
              const otherId =
                relation.source === character.id
                  ? relation.target
                  : relation.source;
              const otherName = names.get(otherId) ?? "未知节点";
              return (
                <div
                  key={relation.id}
                  className="rounded-xl border border-line bg-paper/50 p-2.5 transition-colors hover:border-line-strong hover:bg-surface"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectRelation(relation.id)}
                      className="text-left text-xs font-semibold text-ink hover:text-teal-archive cursor-pointer"
                    >
                      {relation.label}
                    </button>
                    <Badge tone={statusBadgeTone(relation.status)}>
                      {graphStatusName(relation.status)}
                    </Badge>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                    <button
                      type="button"
                      onClick={() => onSelectCharacter(otherId)}
                      className="font-medium text-teal-archive hover:underline cursor-pointer"
                    >
                      → {otherName}
                    </button>
                    <span className="font-mono text-[10px] text-ink-subtle">
                      {relationKindName(relation.kind)} · 第{" "}
                      {relation.first_chapter} 章
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function RelationDetails({
  relation,
  nodes,
  onSelectCharacter,
  onJumpChapter,
}: {
  relation: GraphEdge;
  nodes: GraphNode[];
  onSelectCharacter: (id: string) => void;
  onJumpChapter: (chapter: number) => void;
}) {
  const source = nodes.find((item) => item.id === relation.source);
  const target = nodes.find((item) => item.id === relation.target);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-archive">
          <GitBranch size={14} />
          <span>关联详情</span>
        </span>
        <Badge tone={statusBadgeTone(relation.status)}>
          {graphStatusName(relation.status)}
        </Badge>
      </div>

      <div className="rounded-xl border border-line bg-paper/70 p-3.5 text-center space-y-1.5">
        <button
          type="button"
          onClick={() => source && onSelectCharacter(source.id)}
          className="font-serif text-base font-bold text-ink hover:text-teal-archive cursor-pointer"
        >
          {source?.name ?? "未知节点"}
        </button>
        <div className="text-xs font-medium text-teal-archive">
          — {relation.label} ({relationKindName(relation.kind)}) —
        </div>
        <button
          type="button"
          onClick={() => target && onSelectCharacter(target.id)}
          className="font-serif text-base font-bold text-ink hover:text-teal-archive cursor-pointer"
        >
          {target?.name ?? "未知节点"}
        </button>
      </div>

      <div className="flex items-center justify-between rounded-lg border border-line bg-surface px-3 py-2 text-xs">
        <span className="text-ink-muted">首次确立章节</span>
        <button
          type="button"
          onClick={() => onJumpChapter(relation.first_chapter)}
          className="font-mono font-semibold text-teal-archive hover:underline cursor-pointer"
        >
          第 {relation.first_chapter} 章 ↗
        </button>
      </div>

      <section className="space-y-2">
        <h3 className="text-xs font-bold text-ink">原文证据摘录</h3>
        <blockquote className="rounded-xl border-l-3 border-teal-archive bg-paper px-3.5 py-3 text-xs leading-relaxed text-ink">
          {relation.evidence || "暂无已核验的直接原文引文。"}
        </blockquote>
      </section>
    </div>
  );
}
