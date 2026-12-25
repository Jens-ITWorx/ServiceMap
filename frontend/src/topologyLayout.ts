import type ElkApi from "elkjs/lib/elk-api.js";
import type { Edge, Node } from "@xyflow/react";

type ElkInstance = InstanceType<typeof ElkApi>;

export type TopologyRoute = { x: number; y: number }[];
export type TopologyLayout = {
  positions: Record<string, { x: number; y: number }>;
  routes: Record<string, TopologyRoute>;
};
type ElkPoint = { x: number; y: number };
type ElkRoutedEdge = {
  id: string;
  sections?: { startPoint?: ElkPoint; bendPoints?: ElkPoint[]; endPoint?: ElkPoint }[];
};

/** Must match the node card size in styles.css (.service-node-body). */
export const NODE_WIDTH = 244;
export const NODE_HEIGHT = 122;

let elk: Promise<ElkInstance> | null = null;
/** Bounded LRU: every distinct filter/scope combination used to stay forever. */
const CACHE_LIMIT = 30;
const cache = new Map<string, TopologyLayout>();

function remember(key: string, layout: TopologyLayout): void {
  cache.delete(key);
  cache.set(key, layout);
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * ELK runs in a Web Worker so a large layout never blocks the main thread
 * (drag, scroll and SSE updates stay responsive). Environments without
 * Worker support (unit tests) fall back to the in-thread bundle.
 */
function layoutEngine(): Promise<ElkInstance> {
  elk ??= (async () => {
    if (typeof Worker !== "undefined") {
      const [{ default: Elk }, { default: workerUrl }] = await Promise.all([
        import("elkjs/lib/elk-api.js"),
        import("elkjs/lib/elk-worker.min.js?url"),
      ]);
      return new Elk({ workerUrl });
    }
    const { default: Bundled } = await import("elkjs/lib/elk.bundled.js");
    return new Bundled() as unknown as ElkInstance;
  })();
  return elk;
}

/** The key intentionally excludes health, latency and selected state. */
export function topologyStructureKey(nodes: Node[], edges: Edge[]): string {
  return `${nodes
    .map((node) => node.id)
    .sort()
    .join(",")}|${edges
    .map((edge) => `${edge.source}>${edge.target}`)
    .sort()
    .join(",")}`;
}

export async function arrangeTopology(
  nodes: Node[],
  edges: Edge[],
  vertical = false,
): Promise<TopologyLayout> {
  const key = (vertical ? "vertical:" : "horizontal:") + topologyStructureKey(nodes, edges);
  const cached = cache.get(key);
  if (cached) {
    remember(key, cached);
    return cached;
  }
  // A single card or a single dependency needs no general graph solver.
  if (nodes.length === 1 && !edges.length || !vertical && nodes.length === 2 && edges.length === 1 &&
      edges[0].source !== edges[0].target && nodes.every(n => [edges[0].source, edges[0].target].includes(n.id))) {
    const positions = Object.fromEntries(nodes.map(n => [n.id, {
      x: n.id === edges[0]?.target ? 42 + NODE_WIDTH + 110 : 42, y: 42,
    }]));
    const result = { positions, routes: {} };
    remember(key, result);
    return result;
  }
  const layout = await (await layoutEngine()).layout({
    id: "servicemap-topology",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": vertical ? "DOWN" : "RIGHT",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.spacing.nodeNode": "44",
      "elk.layered.spacing.nodeNodeBetweenLayers": vertical ? "62" : "74",
      // Keep parallel orthogonal routes apart instead of stacking them into one "comb".
      "elk.spacing.edgeEdge": "16",
      "elk.layered.spacing.edgeEdgeBetweenLayers": "16",
      "elk.layered.spacing.edgeNodeBetweenLayers": "28",
      "elk.layered.mergeEdges": "false",
      "elk.padding": "[top=42,left=42,bottom=42,right=42]",
    },
    children: nodes.map((node) => ({ id: node.id, width: NODE_WIDTH, height: NODE_HEIGHT })),
    edges: edges.map((edge) => ({
      id: edge.id,
      sources: [edge.source],
      targets: [edge.target],
    })),
  });
  const positions = Object.fromEntries(
    (layout.children ?? []).map((node) => [
      node.id,
      { x: node.x ?? 0, y: node.y ?? 0 },
    ]),
  );
  const routedEdges = (layout as unknown as { edges?: ElkRoutedEdge[] }).edges ?? [];
  const routes = Object.fromEntries(
    routedEdges.map((edge) => [
      edge.id,
      (edge.sections ?? []).flatMap((section) => [
        section.startPoint,
        ...(section.bendPoints ?? []),
        section.endPoint,
      ]).filter((point): point is ElkPoint => Boolean(point)),
    ]),
  );
  const result = { positions, routes };
  remember(key, result);
  return result;
}

export function clearTopologyLayoutCache(): void {
  cache.clear();
}
