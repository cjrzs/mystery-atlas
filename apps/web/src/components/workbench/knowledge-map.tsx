"use client";

import { useMemo, useState, type RefObject } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { CharacterGraph, type CharacterGraphHandle } from "../character-graph";
import type { GraphNode, WorkbenchAnalysis } from "@/lib/api";
import type { Selection } from "./utils";
import { cn } from "@/lib/cn";

const groups = [
  ["人物", ["person"], "#237267"],
  ["案件", ["case", "trick", "truth"], "#ac493b"],
  ["线索", ["clue", "misdirection", "payoff", "evidence"], "#ae792b"],
  ["事件", ["event"], "#41649b"],
  ["推理", ["suspect", "identity", "deduction"], "#76538e"],
] as const;

export function KnowledgeMap({
  graph,
  selected,
  onSelect,
  controls,
  visibleKinds,
  filters,
}: {
  graph: WorkbenchAnalysis["graph"];
  selected: Selection | null;
  onSelect: (value: Selection | null) => void;
  controls: RefObject<CharacterGraphHandle | null>;
  visibleKinds: Set<string>;
  filters: React.ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [overview, setOverview] = useState(false);
  const [page, setPage] = useState(0);
  const { nodes, edges } = graph;
  const index = useMemo(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const links = new Map(nodes.map((n) => [n.id, new Set<string>()]));
    for (const edge of edges) {
      if (!visibleKinds.has(edge.kind)) continue;
      links.get(edge.source)?.add(edge.target);
      links.get(edge.target)?.add(edge.source);
    }
    const score = (n: GraphNode) =>
      (n.category === "case"
        ? 10000
        : ["truth", "trick", "deduction", "payoff"].includes(n.category)
          ? 1000
          : ["clue", "suspect", "misdirection", "identity"].includes(n.category)
            ? 100
            : 0) + (links.get(n.id)?.size ?? 0);
    const ranked = [...nodes].sort((a, b) => score(b) - score(a));
    return { byId, links, ranked };
  }, [nodes, edges, visibleKinds]);
  const selectedEdge =
    selected?.type === "edge" ? edges.find((e) => e.id === selected.id) : null;
  const anchor =
    index.byId.get(selectedEdge?.source ?? selected?.id ?? "") ??
    index.ranked[0];
  const candidates = useMemo(() => {
    const types: readonly string[] =
      groups.find(([label]) => label === group)?.[1] ?? [];
    const term = query.trim().toLocaleLowerCase();
    return index.ranked.filter(
      (n) =>
        (!types.length || types.includes(n.category)) &&
        (!term ||
          [
            n.name,
            n.role,
            n.description,
            ...(n.aliases ?? []),
            ...(n.quotes ?? []).map((q) => q.excerpt),
          ]
            .join(" ")
            .toLocaleLowerCase()
            .includes(term)),
    );
  }, [group, index, query]);
  const local = !overview && !query && !group;
  const network = useMemo(() => {
    const related = index.links.get(anchor?.id);
    const pool = local
      ? candidates.filter((n) => related?.has(n.id))
      : candidates;
    const size = local ? 8 : 24;
    const pages = Math.max(1, Math.ceil(pool.length / size));
    const current = Math.min(page, pages - 1);
    const shown = pool.slice(current * size, (current + 1) * size);
    if (local && anchor) {
      if (selectedEdge && !shown.some((n) => n.id === selectedEdge.target)) {
        const target = index.byId.get(selectedEdge.target);
        if (target) shown.unshift(target);
      }
      shown.unshift(anchor);
    }
    return { shown, current, pages, count: pool.length };
  }, [index, anchor, local, candidates, page, selectedEdge]);
  const reset = () => {
    setPage(0);
    setQuery("");
    setGroup("");
    setOverview(false);
  };
  const choose = (value: Selection | null) => {
    reset();
    onSelect(value);
  };
  return (
    <>
      <div className="relative z-20 shrink-0 space-y-2 border-b border-line bg-surface px-3 py-2">
        <div className="flex items-center gap-2 text-xs">
          <div className="flex shrink-0 rounded-lg bg-paper-muted p-0.5">
            {["关联", "总览"].map((label, i) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  reset();
                  setOverview(Boolean(i));
                }}
                className={cn(
                  "rounded-md px-2.5 py-1 cursor-pointer",
                  !group &&
                    !query &&
                    overview === Boolean(i) &&
                    "bg-surface text-teal-archive shadow-sm",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-line bg-paper px-2 py-1.5">
            <Search size={14} className="shrink-0 text-ink-muted" />
            <input
              type="search"
              aria-label="检索图谱"
              placeholder="搜名字、线索或原文"
              value={query}
              className="min-w-0 flex-1 bg-transparent outline-none"
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
            />
          </label>
          <button
            type="button"
            aria-label="筛选关系"
            aria-expanded={showFilters}
            onClick={() => setShowFilters(!showFilters)}
            className="cursor-pointer rounded-md border border-line p-1.5 text-ink-muted hover:bg-teal-soft"
          >
            <SlidersHorizontal size={15} />
          </button>
        </div>
        <div className="flex flex-wrap gap-x-2 gap-y-1 text-[11px]">
          {groups.map(([label, types, color]) => {
            const count = nodes.filter((n) =>
              (types as readonly string[]).includes(n.category),
            ).length;
            return (
              <button
                type="button"
                key={label}
                disabled={!count}
                aria-pressed={group === label}
                onClick={() => {
                  setPage(0);
                  setGroup(group === label ? "" : label);
                }}
                className={cn(
                  "inline-flex items-center gap-1 rounded px-1 py-0.5 cursor-pointer disabled:opacity-40",
                  group === label
                    ? "bg-teal-soft font-bold"
                    : "text-ink-muted hover:bg-paper-muted",
                )}
              >
                <span
                  className="size-2 rounded-full"
                  style={{ backgroundColor: color }}
                />
                {label} {count}
              </button>
            );
          })}
        </div>
        {showFilters && filters}
      </div>
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-ink-muted border-b border-line">
        <span className="truncate">
          {local
            ? (anchor?.name ?? "") + " · " + network.count + " 个直接关联"
            : network.count + " 个节点 · 点击查看关联"}
        </span>
        {network.pages > 1 && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              disabled={!network.current}
              aria-label="上一组"
              className="cursor-pointer disabled:opacity-30"
              onClick={() => setPage(network.current - 1)}
            >
              <ChevronLeft size={15} />
            </button>
            {network.current + 1} / {network.pages}
            <button
              disabled={network.current + 1 === network.pages}
              aria-label="下一组"
              className="cursor-pointer disabled:opacity-30"
              onClick={() => setPage(network.current + 1)}
            >
              <ChevronRight size={15} />
            </button>
          </div>
        )}
      </div>
      {network.shown.length ? (
        <CharacterGraph
          ref={controls}
          nodes={network.shown}
          edges={edges}
          chapter={graph.through_chapter}
          visibleKinds={visibleKinds}
          selectedId={local ? (selected?.id ?? anchor?.id) : null}
          centerId={local ? anchor?.id : undefined}
          onSelect={choose}
          onClearSelection={() => onSelect(null)}
        />
      ) : (
        <div className="m-auto text-sm text-ink-muted">
          没有匹配的节点{" "}
          <button className="cursor-pointer text-teal-archive" onClick={reset}>
            清除筛选
          </button>
        </div>
      )}
    </>
  );
}
