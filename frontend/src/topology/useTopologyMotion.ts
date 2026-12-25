import { useMemo, useState, type FocusEvent } from "react";
import type { Edge } from "@xyflow/react";

import type { ServiceNode } from "./ServiceNode";
import type { LivingEdgeData } from "../LivingEdge";
import "../motion.css";

type MotionOptions = {
  hoveredNodeId: string | null;
  selectedId: string | null;
  selectedEdgeId: string | null;
  animateLayout: boolean;
};

// Edges point from a dependency to its consumers. Walk only incident edges,
// once per node, so cycles and multiple root causes share the shortest delay.
function incidentDepths(nodes: ServiceNode[], edges: Edge[]) {
  const downstream = new Map<string, string[]>();
  const depth = new Map<string, number>();
  for (const edge of edges) {
    if (!edge.data?.pulse) continue;
    const targets = downstream.get(edge.source) ?? [];
    targets.push(edge.target);
    downstream.set(edge.source, targets);
  }
  for (const node of nodes) {
    if (node.data.rootCause) depth.set(node.id, 0);
  }
  // Map iteration includes newly discovered nodes in insertion order.
  for (const [source, distance] of depth) {
    for (const target of downstream.get(source) ?? []) {
      if (!depth.has(target)) depth.set(target, distance + 1);
    }
  }
  return depth;
}

export function topologyMotion(
  nodes: ServiceNode[], edges: Edge[],
  { hoveredNodeId, selectedId, selectedEdgeId, animateLayout }: MotionOptions,
  keyboardId: string | null,
) {
  const depth = incidentDepths(nodes, edges);
  const visible = new Set(nodes.map(node => node.id));
  const active = [hoveredNodeId, keyboardId].find(id => id && visible.has(id));
  const relation = !active && selectedEdgeId ? edges.find(edge => edge.id === selectedEdgeId) : null;
  const center = active ?? (!relation && selectedId && visible.has(selectedId) ? selectedId : null);
  const connected = new Set<string>();
  if (center) connected.add(center);
  const styledEdges = edges.map(edge => {
    const highlighted = relation ? relation.id === edge.id : edge.source === center || edge.target === center;
    if (highlighted) {
      connected.add(edge.source);
      connected.add(edge.target);
    }
    const data: LivingEdgeData = {
      ...edge.data,
      signal: highlighted || Boolean(edge.data?.pulse),
      dimmed: Boolean(center || relation) && !highlighted,
      highlighted,
      delay: Math.min(depth.get(edge.source) ?? 0, 6) * 240,
    };
    return { ...edge, animated: false, data,
      className: [edge.className, animateLayout && "layout-motion"].filter(Boolean).join(" "),
    };
  });
  const styledNodes = nodes.map(node => {
    const emphasis = !connected.size ? "" : node.id === center ? "is-focal"
      : connected.has(node.id) ? "is-connected" : "is-muted";
    return {
      ...node,
      className: [node.className, emphasis, animateLayout && "layout-motion"].filter(Boolean).join(" "),
      data: { ...node.data, incidentDelay: Math.min(depth.get(node.id) ?? 0, 6) * 240 },
    };
  });
  return { nodes: styledNodes, edges: styledEdges };
}

export function useTopologyMotion(nodes: ServiceNode[], edges: Edge[], options: MotionOptions) {
  const [keyboardId, setKeyboardId] = useState<string | null>(null);
  const { hoveredNodeId, selectedId, selectedEdgeId, animateLayout } = options;
  const graph = useMemo<{ nodes: ServiceNode[]; edges: Edge[] }>(() => topologyMotion(nodes, edges, {
    hoveredNodeId, selectedId, selectedEdgeId, animateLayout,
  }, keyboardId), [nodes, edges, hoveredNodeId, selectedId, selectedEdgeId, animateLayout, keyboardId]);
  function onFocusCapture(event: FocusEvent<HTMLDivElement>) {
    const node = event.target.closest<HTMLElement>(".react-flow__node");
    setKeyboardId(node?.matches(":focus-visible") ? node.dataset.id ?? null : null);
  }
  return { ...graph, onFocusCapture, onBlurCapture: () => setKeyboardId(null) };
}
