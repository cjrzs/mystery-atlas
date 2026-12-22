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
        style: buildGraphStyle(currentGraphPalette()),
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

      // 跟随系统浅色 / 深色外观实时切换画布配色
      const scheme = window.matchMedia("(prefers-color-scheme: dark)");
      const applyScheme = () => {
        graph.style(buildGraphStyle(currentGraphPalette()));
      };
      scheme.addEventListener("change", applyScheme);

      return () => {
        scheme.removeEventListener("change", applyScheme);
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
          <div className="absolute right-4 bottom-4 z-10 flex items-center gap-0.5 rounded-full p-1 material-glass">
            <button
              type="button"
              onClick={() => zoomBy(1.22)}
              title="放大画布"
              aria-label="放大画布"
              className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition-[background-color,color,transform] duration-200 hover:bg-ink/[0.07] hover:text-ink active:scale-90 cursor-pointer"
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              onClick={() => zoomBy(0.82)}
              title="缩小画布"
              aria-label="缩小画布"
              className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition-[background-color,color,transform] duration-200 hover:bg-ink/[0.07] hover:text-ink active:scale-90 cursor-pointer"
            >
              <Minus size={14} />
            </button>
            <span className="mx-1 h-4 w-px bg-line-strong" />
            <button
              type="button"
              onClick={focusSelected}
              title="聚焦选中人物"
              aria-label="聚焦选中人物"
              className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition-[background-color,color,transform] duration-200 hover:bg-ink/[0.07] hover:text-teal-archive active:scale-90 cursor-pointer"
            >
              <Focus size={14} />
            </button>
            <button
              type="button"
              onClick={fitAll}
              title="适配全图"
              aria-label="适配全图"
              className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition-[background-color,color,transform] duration-200 hover:bg-ink/[0.07] hover:text-ink active:scale-90 cursor-pointer"
            >
              <Maximize2 size={13} />
            </button>
            <button
              type="button"
              onClick={relayout}
              title="重新排布节点"
              aria-label="重新排布节点"
              className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition-[background-color,color,transform] duration-200 hover:bg-ink/[0.07] hover:text-ink active:scale-90 cursor-pointer"
            >
              <RefreshCw size={13} />
            </button>
          </div>
        )}
      </div>
    );
  },
);

/* —— 图谱配色：Apple 系统色，分别适配浅色 / 深色外观 —— */
type GraphPalette = {
  nodeBg: string;
  nodeBorder: string;
  label: string;
  labelBg: string;
  edge: string;
  edgeLabel: string;
  selected: string;
  groups: Record<"investigator" | "victim" | "family" | "staff" | "outsider", [string, string]>;
  kinds: Record<string, string>;
};

const lightGraphPalette: GraphPalette = {
  nodeBg: "#ffffff",
  nodeBorder: "#aeaeb2",
  label: "#1d1d1f",
  labelBg: "#ffffff",
  edge: "#c7c7cc",
  edgeLabel: "#6e6e73",
  selected: "#0071e3",
  groups: {
    investigator: ["#e8f1fc", "#0071e3"],
    victim: ["#fdeeed", "#ff3b30"],
    family: ["#efeffc", "#5856d6"],
    staff: ["#fff4e5", "#ff9500"],
    outsider: ["#f6eefc", "#af52de"],
  },
  kinds: {
    family: "#5856d6",
    conflict: "#ff3b30",
    action: "#0071e3",
    testimony: "#ff9500",
    suspicion: "#af52de",
    romantic: "#ff2d55",
    friendship: "#34c759",
    professional: "#32ade6",
    investigation: "#0071e3",
    crime: "#ff3b30",
    care: "#30b0c7",
    financial: "#ff9500",
    medical: "#5856d6",
    legal: "#af52de",
  },
};

const darkGraphPalette: GraphPalette = {
  nodeBg: "#2c2c2e",
  nodeBorder: "#636366",
  label: "#f5f5f7",
  labelBg: "#1c1c1e",
  edge: "#48484a",
  edgeLabel: "#aeaeb2",
  selected: "#0a84ff",
  groups: {
    investigator: ["#0a2a4d", "#0a84ff"],
    victim: ["#3b1513", "#ff453a"],
    family: ["#1f1e45", "#5e5ce6"],
    staff: ["#3a2607", "#ff9f0a"],
    outsider: ["#331a40", "#bf5af2"],
  },
  kinds: {
    family: "#5e5ce6",
    conflict: "#ff453a",
    action: "#0a84ff",
    testimony: "#ff9f0a",
    suspicion: "#bf5af2",
    romantic: "#ff375f",
    friendship: "#30d158",
    professional: "#64d2ff",
    investigation: "#0a84ff",
    crime: "#ff453a",
    care: "#40c8e0",
    financial: "#ff9f0a",
    medical: "#5e5ce6",
    legal: "#bf5af2",
  },
};

function currentGraphPalette(): GraphPalette {
  if (typeof window === "undefined") return lightGraphPalette;
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? darkGraphPalette
    : lightGraphPalette;
}

const GRAPH_FONT =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Noto Sans SC", sans-serif';

function buildGraphStyle(p: GraphPalette): cytoscape.StylesheetJson {
  return [
    {
      selector: "node",
      style: {
        "background-color": p.nodeBg,
        "border-color": p.nodeBorder,
        "border-width": 2,
        width: 56,
        height: 56,
        label: "data(label)",
        color: p.label,
        "font-family": GRAPH_FONT,
        "font-size": 14,
        "font-weight": 600,
        "text-valign": "bottom",
        "text-margin-y": 8,
        "text-background-color": p.labelBg,
        "text-background-opacity": 0.9,
        "text-background-padding": "4px",
        "text-background-shape": "roundrectangle",
        "overlay-opacity": 0,
        "underlay-color": p.selected,
        "underlay-opacity": 0,
        "underlay-padding": 8,
        "underlay-shape": "ellipse",
        "transition-property": "border-width, underlay-opacity, opacity",
        "transition-duration": 220,
      },
    },
    {
      selector: "node.is-core",
      style: {
        width: 72,
        height: 72,
        "border-width": 3,
        "font-size": 15,
        "font-weight": 700,
      },
    },
    ...(Object.entries(p.groups) as [string, [string, string]][]).map(([group, [bg, border]]) => ({
      selector: `.group-${group}`,
      style: { "background-color": bg, "border-color": border },
    })),
    {
      selector: "edge",
      style: {
        width: 1.6,
        "line-color": p.edge,
        "target-arrow-color": p.edge,
        "target-arrow-shape": "none",
        "curve-style": "bezier",
        label: "data(label)",
        color: p.edgeLabel,
        "font-family": GRAPH_FONT,
        "font-size": 12,
        "text-background-color": p.labelBg,
        "text-background-opacity": 0.92,
        "text-background-padding": "3px",
        "text-background-shape": "roundrectangle",
        "text-rotation": "autorotate",
        "overlay-opacity": 0,
        "transition-property": "width, line-color, opacity",
        "transition-duration": 220,
      },
    },
    ...Object.entries(p.kinds).map(([kind, color]) => ({
      selector: `.kind-${kind}`,
      style:
        kind === "conflict" || kind === "crime"
          ? { "line-color": color, width: 2.2 }
          : { "line-color": color },
    })),
    { selector: ".status-inferred", style: { "line-style": "dashed" } },
    { selector: ".status-disputed", style: { "line-style": "dotted", width: 2.6 } },
    {
      selector: "node.is-selected",
      style: {
        "border-width": 3.5,
        "border-color": p.selected,
        "underlay-opacity": 0.18,
        "z-index": 20,
      },
    },
    {
      selector: "edge.is-selected",
      style: { width: 3.6, "line-color": p.selected, "z-index": 20 },
    },
    { selector: "node.is-hovered", style: { "border-width": 3.5, "underlay-opacity": 0.1, "z-index": 15 } },
    { selector: ".is-muted", style: { opacity: 0.14 } },
  ] as cytoscape.StylesheetJson;
}
