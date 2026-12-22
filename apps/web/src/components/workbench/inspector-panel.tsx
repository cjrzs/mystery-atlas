"use client";

import type { FormEvent } from "react";
import {
  ArrowUpRight,
  Bot,
  FileCheck2,
  GitBranch,
  PanelRightClose,
  ArrowUp,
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
import {
  clueCategoryName,
  clueLifecycleName,
  graphStatusName,
  relationKindName,
} from "@/lib/graph-labels";
import { CHARACTER_GROUP_LABELS, labelOf } from "@/lib/labels";
import {
  analysisEmptyDetail,
  type InspectorTab,
  type Selection,
} from "./utils";

/* Apple 通讯录风格头像：按人物阵营使用系统色渐变 */
function groupAvatarTone(group: string): string {
  switch (group) {
    case "investigator":
      return "from-[#64a8ff] to-[#1f6bf0]";
    case "victim":
      return "from-[#ff8a80] to-[#e0354b]";
    case "family":
      return "from-[#9b93ff] to-[#5a4be0]";
    case "staff":
      return "from-[#ffc46b] to-[#f08a24]";
    case "outsider":
      return "from-[#d99bff] to-[#9a4fd0]";
    default:
      return "from-[#b4b8c2] to-[#7c818c]";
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
  if (status === "confirmed") return "green";
  if (status === "disputed") return "crimson";
  if (status === "inferred") return "amber";
  return "neutral";
}

const segmentClass =
  "inline-flex flex-1 items-center justify-center gap-1 rounded-[7px] px-2 py-1 text-[12px] font-medium transition-[background-color,color,box-shadow] duration-200 cursor-pointer";
const segmentActive =
  "bg-surface text-ink shadow-[0_0_0_0.5px_rgb(0_0_0/0.04),0_3px_8px_rgb(0_0_0/0.1),0_1px_1px_rgb(0_0_0/0.04)] dark:bg-paper-muted";
const segmentIdle = "text-ink-muted hover:text-ink";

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
      <div className="flex h-12 shrink-0 items-center gap-2 px-3">
        <div className="flex flex-1 items-center gap-0.5 rounded-[10px] bg-ink/[0.06] p-[3px]">
        <button
          type="button"
          onClick={() => onTabChange("details")}
          className={cn(segmentClass, tab === "details" ? segmentActive : segmentIdle)}
        >
          详情
        </button>
        <button
          type="button"
          onClick={() => onTabChange("evidence")}
          className={cn(segmentClass, tab === "evidence" ? segmentActive : segmentIdle)}
        >
          <span>证据</span>
          <span className="rounded-full bg-ink/[0.08] px-1.5 text-[10px] font-semibold tabular-nums text-ink-muted">
            {visibleEvidence.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => onTabChange("assistant")}
          className={cn(segmentClass, tab === "assistant" ? segmentActive : segmentIdle)}
        >
          <Sparkles size={12} />
          <span>助手</span>
        </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          title="收起分析面板"
          aria-label="收起分析面板"
          className="hidden md:flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-ink/[0.06] hover:text-ink cursor-pointer"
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
          <div className="flex items-center gap-1.5 px-1 text-[12px] font-semibold text-ink-subtle">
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
                  className="w-full rounded-2xl bg-ink/[0.035] p-3.5 text-left transition-[background-color,transform] duration-200 hover:bg-ink/[0.06] active:scale-[0.99] cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone={statusBadgeTone(evidence.status)}>
                      {graphStatusName(evidence.status)}
                    </Badge>
                    <span className="inline-flex items-center gap-0.5 tabular-nums text-[10px] text-ink-subtle">
                      第 {evidence.first_chapter} 章 ·{" "}
                      {clueCategoryName(evidence.clue_category || evidence.source_type)}
                      {evidence.lifecycle_stage
                        ? ` · ${clueLifecycleName(evidence.lifecycle_stage)}`
                        : ""}
                      <ArrowUpRight size={11} />
                    </span>
                  </div>
                  <div className="mt-2 font-display text-[15px] font-semibold text-ink">
                    {evidence.title}
                  </div>
                  <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
                    {evidence.summary}
                  </p>
                  {evidence.reasoning_value && (
                    <p className="mt-2 text-[12px] leading-relaxed text-teal-archive">
                      推理价值：{evidence.reasoning_value}
                    </p>
                  )}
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
          <div className="flex items-center gap-3 border-b border-line/70 px-4 py-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#7aa8ff] via-[#5b6cff] to-[#9a4fd0] text-white shadow-[inset_0_0.5px_0_rgb(255_255_255/0.4)]">
              <Bot size={17} />
            </span>
            <div className="min-w-0 leading-tight">
              <div className="truncate text-[14px] font-semibold text-ink">
                {readerBook?.work_title ?? "本书"}助手
              </div>
              <div className="mt-0.5 text-[11px] text-ink-muted">
                只使用第 1 至 {chapter} 章的结构化数据
              </div>
            </div>
          </div>

          <div className="flex flex-1 flex-col overflow-y-auto px-3.5 py-4 space-y-1.5">
            {messages.length === 0 && (
              <div className="mx-auto max-w-[260px] py-6 text-center text-[12px] leading-relaxed text-ink-subtle">
                你可以随时询问截至第 <strong className="text-ink">{chapter}</strong>{" "}
                章的人物关系、疑点或线索；回答仅基于本书当前已生成的结构化证据。
              </div>
            )}
            {messages.map((message, index) => (
              <div
                key={`${message.role}-${index}`}
                className={cn(
                  "max-w-[82%] rounded-[18px] px-3.5 py-2 text-[14px] leading-snug whitespace-pre-wrap animate-rise",
                  message.role === "user"
                    ? "self-end rounded-br-[6px] bg-teal-archive text-white"
                    : "self-start rounded-bl-[6px] bg-ink/[0.07] text-ink",
                )}
              >
                {message.text}
              </div>
            ))}
          </div>

          <form
            onSubmit={onAskAssistant}
            className="flex items-center gap-2 border-t border-line/70 px-3 py-2.5"
          >
            <input
              value={question}
              disabled={!readerBook}
              onChange={(event) => onQuestionChange(event.target.value)}
              placeholder="询问人物关系、线索或矛盾…"
              className="h-9 flex-1 rounded-full bg-surface px-4 text-[14px] text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)] placeholder:text-ink-subtle transition-shadow focus:shadow-[inset_0_0_0_1px_var(--color-teal-archive),0_0_0_3px_color-mix(in_srgb,var(--color-teal-archive)_22%,transparent)] focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!readerBook || !question.trim()}
              aria-label="发送问题"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-archive text-white transition-[background-color,transform,opacity] duration-200 hover:bg-teal-deep active:scale-90 disabled:bg-ink/[0.15] disabled:opacity-100 cursor-pointer"
            >
              <ArrowUp size={17} strokeWidth={2.6} />
            </button>
          </form>
        </div>
      )}

      {/* 底部快捷切助手栏 */}
      {tab !== "assistant" && (
        <button
          type="button"
          onClick={() => onTabChange("assistant")}
          className="group m-3 mt-0 flex h-11 shrink-0 items-center justify-between rounded-full bg-ink/[0.05] pl-4 pr-3 text-[13px] font-medium text-teal-archive transition-[background-color,transform] duration-200 hover:bg-ink/[0.08] active:scale-[0.98] cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Sparkles size={14} />
            <span>询问本书助手</span>
          </span>
          <span className="tabular-nums text-[10px] text-ink-subtle">第 {chapter} 章内</span>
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
            "flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-b font-display text-[19px] font-semibold text-white shadow-[inset_0_0.5px_0_rgb(255_255_255/0.35),0_2px_6px_rgb(0_0_0/0.12)]",
            groupAvatarTone(character.group),
          )}
        >
          {character.name.slice(0, 1)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={groupBadgeTone(character.group)}>
              {labelOf(CHARACTER_GROUP_LABELS, character.group, character.role || "人物")}
            </Badge>
            <button
              type="button"
              onClick={() => onJumpChapter(character.first_chapter)}
              className="text-[11px] tabular-nums text-ink-subtle hover:text-teal-archive cursor-pointer"
            >
              首次出场：第 {character.first_chapter} 章
            </button>
          </div>
          <h2 className="mt-1 font-display text-[20px] font-semibold tracking-tight text-ink">
            {character.name}
          </h2>
          {character.role && (
            <p className="text-[13px] text-ink-muted">{character.role}</p>
          )}
        </div>
      </div>

      <p className="rounded-2xl bg-ink/[0.035] p-3.5 text-[13px] leading-relaxed text-ink">
        {character.description || "暂无人物档案描述。"}
      </p>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="px-1 text-[12px] font-semibold text-ink-subtle">直接关联</h3>
          <span className="tabular-nums text-[11px] text-ink-subtle">
            {related.length} 条
          </span>
        </div>

        {related.length === 0 ? (
          <p className="px-1 text-[13px] text-ink-subtle">
            截至第 {chapter} 章尚未建立直接人物连线。
          </p>
        ) : (
          <div className="divide-y divide-line overflow-hidden rounded-2xl bg-ink/[0.035]">
            {related.map((relation) => {
              const otherId =
                relation.source === character.id
                  ? relation.target
                  : relation.source;
              const otherName = names.get(otherId) ?? "未知人物";
              return (
                <div
                  key={relation.id}
                  className="px-3.5 py-2.5 transition-colors hover:bg-ink/[0.03]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectRelation(relation.id)}
                      className="text-left text-[13px] font-medium text-ink hover:text-teal-archive cursor-pointer"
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
                    <span className="tabular-nums text-[10px] text-ink-subtle">
                      {relationKindName(relation.kind)} · 第 {relation.first_chapter} 章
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
        <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-teal-archive">
          <GitBranch size={14} />
          <span>人物关系档案</span>
        </span>
        <Badge tone={statusBadgeTone(relation.status)}>
          {graphStatusName(relation.status)}
        </Badge>
      </div>

      <div className="rounded-2xl bg-ink/[0.035] px-4 py-5 text-center space-y-2">
        <button
          type="button"
          onClick={() => source && onSelectCharacter(source.id)}
          className="font-display text-[17px] font-semibold text-ink hover:text-teal-archive cursor-pointer"
        >
          {source?.name ?? "未知人物"}
        </button>
        <div className="text-[12px] font-medium text-teal-archive">
          — {relation.label} ({relationKindName(relation.kind)}) —
        </div>
        <button
          type="button"
          onClick={() => target && onSelectCharacter(target.id)}
          className="font-display text-[17px] font-semibold text-ink hover:text-teal-archive cursor-pointer"
        >
          {target?.name ?? "未知人物"}
        </button>
      </div>

      <div className="flex items-center justify-between rounded-xl bg-ink/[0.035] px-3.5 py-2.5 text-[13px]">
        <span className="text-ink-muted">首次确立章节</span>
        <button
          type="button"
          onClick={() => onJumpChapter(relation.first_chapter)}
          className="tabular-nums font-semibold text-teal-archive hover:underline cursor-pointer"
        >
          第 {relation.first_chapter} 章 ↗
        </button>
      </div>

      <section className="space-y-2">
        <h3 className="px-1 text-[12px] font-semibold text-ink-subtle">原文证据摘录</h3>
        <blockquote className="rounded-r-2xl rounded-l-[4px] border-l-[3px] border-teal-archive bg-ink/[0.035] px-3.5 py-3 font-serif text-[14px] leading-relaxed text-ink">
          {relation.evidence || "暂无已核验的直接原文引文。"}
        </blockquote>
      </section>
    </div>
  );
}
