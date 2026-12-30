"use client";

import { BookAssistant } from "./book-assistant";
import type { Assistant } from "./use-book-assistant";
import {
  ArrowUpRight,
  FileCheck2,
  GitBranch,
  PanelRightClose,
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
  assistant: Assistant;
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
  assistant,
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
              aliases={analysis.person_aliases?.[selectedCharacter.id] ?? []}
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
              chapter={chapter}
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
        <BookAssistant key={assistant.scope} chat={assistant} title={readerBook?.work_title ?? "本书"} />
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
          <span className="tabular-nums text-[10px] text-ink-subtle">{assistant.truthMode ? "全书真相" : `第 ${chapter} 章内`}</span>
        </button>
      )}
    </aside>
  );
}

function CharacterDetails({
  character,
  aliases,
  edges,
  nodes,
  chapter,
  onSelectCharacter,
  onSelectRelation,
  onJumpChapter,
}: {
  character: GraphNode;
  aliases: string[];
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
      <div className="flex items-center gap-3">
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
          {aliases.length > 0 && (
            <p className="mt-1 break-words text-xs leading-relaxed text-ink-muted">
              其他称呼 · {aliases.join("、")}
            </p>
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
                      {(relation.records?.length ?? 0) > 1 && (
                        <span className="ml-2 text-[11px] font-normal text-ink-muted">
                          {relation.records?.length} 条记录
                        </span>
                      )}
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
                      {relation.source === character.id ? "→" : "←"} {otherName}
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
  chapter,
  nodes,
  onSelectCharacter,
  onJumpChapter,
}: {
  relation: GraphEdge;
  chapter: number;
  nodes: GraphNode[];
  onSelectCharacter: (id: string) => void;
  onJumpChapter: (chapter: number) => void;
}) {
  const source = nodes.find((item) => item.id === relation.source);
  const target = nodes.find((item) => item.id === relation.target);
  const records = (relation.records ?? []).filter((record) => record.chapter <= chapter);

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
        <span className="text-ink-muted">首次记录章节</span>
        <button
          type="button"
          onClick={() => onJumpChapter(relation.first_chapter)}
          className="tabular-nums font-semibold text-teal-archive hover:underline cursor-pointer"
        >
          第 {relation.first_chapter} 章 ↗
        </button>
      </div>

      <section className="space-y-2">
        {records.length ? (
          <>
            <h3 className="px-1 text-[12px] font-semibold text-ink-subtle">
              关系记录 · {records.length} 条
            </h3>
            {records.map((record, i) => (
              <details key={`${relation.id}-${i}`} className="border-t border-line py-2 text-[13px]">
                <summary className="cursor-pointer break-words rounded-sm font-medium hover:text-teal-archive">
                  第 {record.chapter} 章 · {record.label}
                </summary>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                  <span>{record.reversed ? target?.name : source?.name} → {record.reversed ? source?.name : target?.name}</span>
                  <Badge tone={statusBadgeTone(record.status)}>{graphStatusName(record.status)}</Badge>
                </div>
                <blockquote className="my-2 border-l-2 border-teal-archive/30 pl-3 font-serif leading-relaxed">
                  {record.evidence || "暂无已核验的直接原文引文。"}
                </blockquote>
                <button type="button" onClick={() => onJumpChapter(record.chapter)}
                  className="cursor-pointer text-xs text-teal-archive hover:underline">
                  查看第 {record.chapter} 章 ↗
                </button>
              </details>
            ))}
          </>
        ) : (
          <>
            <h3 className="px-1 text-[12px] font-semibold text-ink-subtle">原文证据摘录</h3>
            <blockquote className="rounded-r-2xl rounded-l-[4px] border-l-[3px] border-teal-archive bg-ink/[0.035] px-3.5 py-3 font-serif text-[14px] leading-relaxed text-ink">
              {relation.evidence || "暂无已核验的直接原文引文。"}
            </blockquote>
          </>
        )}
      </section>
    </div>
  );
}
