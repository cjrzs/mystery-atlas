"use client";

import cytoscape, { type Core, type Position } from "cytoscape";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
} from "react";
import { Focus, Maximize2, Minus, Plus, RefreshCw } from "lucide-react";
import type { GraphEdge, GraphNode } from "@/lib/api";
import { relationCategory } from "@/lib/graph-labels";

type GraphSelection =
  | { type: "node"; id: string }
  | { type: "edge"; id: string };

export type CharacterGraphHandle = {
  focusSelected: () => void;
  fitAll: () => void;
  relayout: () => void;
};

type CharacterGraphProps = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  chapter: number;
  visibleKinds: Set<string>;
  selectedId: string | null;
  onSelect: (selection: GraphSelection) => void;
  onClearSelection?: () => void;
};

export const CharacterGraph = forwardRef<CharacterGraphHandle, CharacterGraphProps>(
  function CharacterGraph(
    { nodes, edges, chapter, visibleKinds, selectedId, onSelect, onClearSelection },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const graphRef = useRef<Core | null>(null);
    const positionCacheRef = useRef<Map<string, Position>>(new Map());
    const onSelectRef = useRef(onSelect);
    const onClearRef = useRef(onClearSelection);

    useEffect(() => {
      onSelectRef.current = onSelect;
      onClearRef.current = onClearSelection;
    }, [onClearSelection, onSelect]);

    const { elements, coreNodeIds, nodeCount } = useMemo(() => {
      const visibleNodes = nodes.filter((node) => node.first_chapter <= chapter);
      const nodeIds = new Set(visibleNodes.map((node) => node.id));
      const visibleEdges = edges.filter(
        (edge) =>
          edge.first_chapter <= chapter &&
          nodeIds.has(edge.source) &&
          nodeIds.has(edge.target) &&
          visibleKinds.has(edge.kind),
      );
      const degreeByNode = new Map(visibleNodes.map((node) => [node.id, 0]));
      for (const edge of visibleEdges) {
        degreeByNode.set(edge.source, (degreeByNode.get(edge.source) ?? 0) + 1);
        degreeByNode.set(edge.target, (degreeByNode.get(edge.target) ?? 0) + 1);
      }
      const coreCount =
        visibleNodes.length >= 12 ? 3 : visibleNodes.length >= 5 ? 2 : 1;
      const coreNodeIds = new Set(
        [...visibleNodes]
          .sort(
            (left, right) =>
              (degreeByNode.get(right.id) ?? 0) -
                (degreeByNode.get(left.id) ?? 0) ||
              left.first_chapter - right.first_chapter ||
              left.name.localeCompare(right.name, "zh-CN"),
          )
          .slice(0, coreCount)
          .map((node) => node.id),
      );

      return {
        nodeCount: visibleNodes.length,
        coreNodeIds,
        elements: [
          ...visibleNodes.map((node) => ({
            data: {
              id: node.id,
              label: node.name,
              role: node.role,
              group: node.group,
              degree: degreeByNode.get(node.id) ?? 0,
            },
            classes: `group-${node.group}${coreNodeIds.has(node.id) ? " is-core" : ""}`,
          })),
          ...visibleEdges.map((edge) => ({
            data: {
              id: edge.id,
              source: edge.source,
              target: edge.target,
              label: edge.label,
              status: edge.status,
            },
            classes: `kind-${relationCategory(edge.kind)} status-${edge.status}`,
          })),
        ],
      };
    }, [chapter, edges, nodes, visibleKinds]);

    const runCoseLayout = useCallback(
      (graph: Core, randomize: boolean) => {
        if (graph.nodes().length === 0) return;
        const layout = graph.layout({
          name: "cose",
          fit: true,
          padding: 52,
          animate: false,
          randomize,
          nodeRepulsion: (node) => (node.hasClass("is-core") ? 900_000 : 450_000),
          idealEdgeLength: (edge) =>
            coreNodeIds.has(edge.source().id()) ||
            coreNodeIds.has(edge.target().id())
              ? 96
              : 132,
          edgeElasticity: 120,
          nestingFactor: 1.15,
          gravity: 1.15,
          numIter: randomize ? 1000 : 320,
        });
        layout.run();
        graph.nodes().forEach((node) => {
          const pos = node.position();
          positionCacheRef.current.set(node.id(), { x: pos.x, y: pos.y });
        });
      },
      [coreNodeIds],
    );

    useEffect(() => {
      if (!containerRef.current) return;

      const graph = cytoscape({
        container: containerRef.current,
        elements: [],
        minZoom: 0.45,
        maxZoom: 2.1,
        wheelSensitivity: 0.25,
        boxSelectionEnabled: false,
        style: [
          {
            selector: "node",
            style: {
              "background-color": "#fdfbf7",
              "border-color": "#868b91",
              "border-width": 2,
              width: 58,
              height: 58,
              label: "data(label)",
              color: "#1f2429",
              "font-family": "Inter, PingFang SC, Noto Sans SC, sans-serif",
              "font-size": 14,
              "font-weight": 600,
              "text-valign": "bottom",
              "text-margin-y": 8,
              "text-background-color": "#f7f4ee",
              "text-background-opacity": 0.94,
              "text-background-padding": "4px",
              "text-background-shape": "roundrectangle",
              "overlay-opacity": 0,
            },
          },
          {
            selector: "node.is-core",
            style: {
              width: 74,
              height: 74,
              "border-width": 3.5,
              "border-color": "#1d6a62",
              "font-size": 15,
              "font-weight": 700,
            },
          },
          {
            selector: ".group-investigator",
            style: { "background-color": "#e1f0ed", "border-color": "#1d6a62" },
          },
          {
            selector: ".group-victim",
            style: { "background-color": "#f6e5e3", "border-color": "#a63d33" },
          },
          {
            selector: ".group-family",
            style: { "background-color": "#e7eef7", "border-color": "#3e5c8a" },
          },
          {
            selector: ".group-staff",
            style: { "background-color": "#f7eedb", "border-color": "#9e7022" },
          },
          {
            selector: ".group-outsider",
            style: { "background-color": "#eeeaf5", "border-color": "#6d5d85" },
          },
          {
            selector: "edge",
            style: {
              width: 1.75,
              "line-color": "#9e9689",
              "target-arrow-color": "#9e9689",
              "target-arrow-shape": "none",
              "curve-style": "bezier",
              label: "data(label)",
              color: "#5a616a",
              "font-family": "Inter, PingFang SC, Noto Sans SC, sans-serif",
              "font-size": 12,
              "text-background-color": "#f7f4ee",
              "text-background-opacity": 0.95,
              "text-background-padding": "3px",
              "text-rotation": "autorotate",
              "overlay-opacity": 0,
            },
          },
          { selector: ".kind-family", style: { "line-color": "#3e5c8a" } },
          { selector: ".kind-conflict", style: { "line-color": "#a63d33", width: 2.3 } },
          { selector: ".kind-action", style: { "line-color": "#1d6a62" } },
          { selector: ".kind-testimony", style: { "line-color": "#9e7022" } },
          { selector: ".kind-suspicion", style: { "line-color": "#6d5d85" } },
          { selector: ".kind-romantic", style: { "line-color": "#9c526b" } },
          { selector: ".kind-friendship", style: { "line-color": "#1d6a62" } },
          { selector: ".kind-professional", style: { "line-color": "#3e5c8a" } },
          { selector: ".kind-investigation", style: { "line-color": "#1d6a62" } },
          { selector: ".kind-crime", style: { "line-color": "#a63d33", width: 2.3 } },
          { selector: ".kind-care", style: { "line-color": "#3e7d73" } },
          { selector: ".kind-financial", style: { "line-color": "#9e7022" } },
          { selector: ".kind-medical", style: { "line-color": "#3e5c8a" } },
          { selector: ".kind-legal", style: { "line-color": "#6d5d85" } },
          { selector: ".status-inferred", style: { "line-style": "dashed" } },
          { selector: ".status-disputed", style: { "line-style": "dotted", width: 2.6 } },
          {
            selector: ".is-selected",
            style: {
              "border-width": 4,
              "border-color": "#1f2429",
              "z-index": 20,
            },
          },
          {
            selector: "edge.is-selected",
            style: { width: 3.8, "line-color": "#1f2429", "z-index": 20 },
          },
          { selector: ".is-hovered", style: { "border-width": 3.5, "z-index": 15 } },
          { selector: ".is-muted", style: { opacity: 0.16 } },
        ],
      });

      graph.on("tap", "node", (event) =>
        onSelectRef.current({ type: "node", id: event.target.id() }),
      );
      graph.on("tap", "edge", (event) =>
        onSelectRef.current({ type: "edge", id: event.target.id() }),
      );
      graph.on("tap", (event) => {
        if (event.target === graph) {
          graph.elements().removeClass("is-selected is-muted");
          onClearRef.current?.();
        }
      });
      graph.on("mouseover", "node", (event) => {
        event.target.addClass("is-hovered");
        if (containerRef.current) containerRef.current.style.cursor = "pointer";
      });
      graph.on("mouseout", "node", (event) => {
        event.target.removeClass("is-hovered");
        if (containerRef.current) containerRef.current.style.cursor = "grab";
      });
      graph.on("dragfree", "node", (event) => {
        const pos = event.target.position();
        positionCacheRef.current.set(event.target.id(), { x: pos.x, y: pos.y });
      });

      graphRef.current = graph;

      const observer = new ResizeObserver(() => {
        graph.resize();
      });
      observer.observe(containerRef.current);

      return () => {
        observer.disconnect();
        graph.destroy();
        graphRef.current = null;
      };
    }, []);

    // 增量同步节点与边：已有节点保留坐标，避免切章或筛选时整图乱跳
    useEffect(() => {
      const graph = graphRef.current;
      if (!graph) return;

      graph.nodes().forEach((node) => {
        const pos = node.position();
        positionCacheRef.current.set(node.id(), { x: pos.x, y: pos.y });
      });

      const hadCachedNodes = elements.some(
        (el) => !("source" in el.data) && positionCacheRef.current.has(el.data.id),
      );
      let hasNewNodes = false;

      graph.batch(() => {
        graph.elements().remove();
        const positionedElements = elements.map((el) => {
          if ("source" in el.data) return el;
          const cached = positionCacheRef.current.get(el.data.id);
          if (cached) {
            return { ...el, position: { x: cached.x, y: cached.y } };
          }
          hasNewNodes = true;
          return el;
        });
        graph.add(positionedElements);
      });

      if (!hadCachedNodes) {
        runCoseLayout(graph, true);
      } else if (hasNewNodes) {
        runCoseLayout(graph, false);
      } else {
        graph.fit(undefined, 52);
      }
    }, [elements, runCoseLayout]);

    useEffect(() => {
      const graph = graphRef.current;
      if (!graph) return;
      graph.elements().removeClass("is-selected is-muted");
      if (!selectedId || !graph.getElementById(selectedId).length) return;

      const selected = graph.getElementById(selectedId);
      selected.addClass("is-selected");
      if (selected.isNode()) {
        const neighborhood = selected.closedNeighborhood();
        graph.elements().difference(neighborhood).addClass("is-muted");
      }
    }, [selectedId, elements]);

    const zoomBy = (factor: number) => {
      const graph = graphRef.current;
      if (!graph) return;
      const nextZoom = Math.min(2.1, Math.max(0.45, graph.zoom() * factor));
      graph.zoom({
        level: nextZoom,
        renderedPosition: { x: graph.width() / 2, y: graph.height() / 2 },
      });
    };

    const fitAll = useCallback(() => {
      graphRef.current?.fit(undefined, 52);
    }, []);

    const focusSelected = useCallback(() => {
      const graph = graphRef.current;
      if (!graph) return;
      if (selectedId && graph.getElementById(selectedId).length) {
        const target = graph.getElementById(selectedId);
        const targetSet = target.isNode() ? target.closedNeighborhood() : target;
        graph.animate({
          fit: { eles: targetSet, padding: 80 },
          duration: 240,
        });
      } else {
        graph.fit(undefined, 52);
      }
    }, [selectedId]);

    const relayout = useCallback(() => {
      const graph = graphRef.current;
      if (!graph) return;
      positionCacheRef.current.clear();
      runCoseLayout(graph, true);
    }, [runCoseLayout]);

    useImperativeHandle(
      ref,
      () => ({
        focusSelected,
        fitAll,
        relayout,
      }),
      [fitAll, focusSelected, relayout],
    );

    return (
      <div className="relative h-full w-full min-h-[340px] flex-1 archive-grid-bg overflow-hidden">
        <div
          ref={containerRef}
          aria-label="人物关系图谱"
          className="h-full w-full cursor-grab active:cursor-grabbing"
        />

        {/* 右下角悬浮画布控制条 */}
        {nodeCount > 0 && (
          <div className="absolute right-3 bottom-3 z-10 flex items-center gap-1 rounded-xl border border-line bg-surface/95 p-1 shadow-md backdrop-blur-sm">
            <button
              type="button"
              onClick={() => zoomBy(1.22)}
              title="放大画布"
              aria-label="放大画布"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted hover:bg-paper-muted hover:text-ink cursor-pointer"
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              onClick={() => zoomBy(0.82)}
              title="缩小画布"
              aria-label="缩小画布"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted hover:bg-paper-muted hover:text-ink cursor-pointer"
            >
              <Minus size={14} />
            </button>
            <span className="mx-0.5 h-4 w-px bg-line" />
            <button
              type="button"
              onClick={focusSelected}
              title="聚焦选中人物"
              aria-label="聚焦选中人物"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted hover:bg-paper-muted hover:text-teal-archive cursor-pointer"
            >
              <Focus size={14} />
            </button>
            <button
              type="button"
              onClick={fitAll}
              title="适配全图"
              aria-label="适配全图"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted hover:bg-paper-muted hover:text-ink cursor-pointer"
            >
              <Maximize2 size={13} />
            </button>
            <button
              type="button"
              onClick={relayout}
              title="重新排布节点"
              aria-label="重新排布节点"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted hover:bg-paper-muted hover:text-ink cursor-pointer"
            >
              <RefreshCw size={13} />
            </button>
          </div>
        )}
      </div>
    );
  },
);
