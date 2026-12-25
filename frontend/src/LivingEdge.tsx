import { BaseEdge, type EdgeProps } from "@xyflow/react";
import { memo } from "react";

export type LivingEdgeData = {
  relation?: "depends_on" | "routes_to" | "review";
  signal?: boolean;
  /** A light pulse runs along the edge; reserved for the incident path. */
  pulse?: boolean;
  selected?: boolean;
  route?: { x: number; y: number }[];
  dimmed?: boolean;
  highlighted?: boolean;
  delay?: number;
};

/**
 * Orthogonal route with softened bends. Every bend yields one L and one Q, so
 * two routes with equally many points still morph into each other.
 */
function roundedPath(points: { x: number; y: number }[], radius = 10): string {
  const parts = [`M${points[0].x} ${points[0].y}`];
  for (let index = 1; index < points.length - 1; index += 1) {
    const [from, bend, to] = [points[index - 1], points[index], points[index + 1]];
    const before = Math.hypot(bend.x - from.x, bend.y - from.y) || 1;
    const after = Math.hypot(to.x - bend.x, to.y - bend.y) || 1;
    const r = Math.min(radius, before / 2, after / 2);
    parts.push(
      `L${bend.x - ((bend.x - from.x) / before) * r} ${bend.y - ((bend.y - from.y) / before) * r}`,
      `Q${bend.x} ${bend.y} ${bend.x + ((to.x - bend.x) / after) * r} ${bend.y + ((to.y - bend.y) / after) * r}`,
    );
  }
  const last = points[points.length - 1];
  parts.push(`L${last.x} ${last.y}`);
  return parts.join(" ");
}

function LivingEdgeView({
  sourceX,
  sourceY,
  targetX,
  targetY,
  markerEnd,
  data,
}: EdgeProps) {
  const edgeData = (data ?? {}) as LivingEdgeData;
  const route = edgeData.route?.filter(
    (point) => Number.isFinite(point.x) && Number.isFinite(point.y),
  );
  const path =
    route && route.length >= 2
      ? roundedPath(route)
      : `M${sourceX} ${sourceY} L${targetX} ${targetY}`;
  const relation = edgeData.relation ?? "depends_on";
  const classes = [
    "living-edge-path",
    `living-edge-${relation}`,
    edgeData.selected ? "is-selected" : "",
    edgeData.signal ? "has-signal" : "",
    edgeData.dimmed ? "is-dimmed" : "",
    edgeData.highlighted ? "is-highlighted" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <g className="living-edge" aria-hidden="true">
      <BaseEdge path={path} markerEnd={markerEnd} className={classes} />
      {edgeData.pulse && (
        <path
          d={path}
          className="living-edge-pulse"
          pathLength={100}
          style={{ animationDelay: `${edgeData.delay ?? 0}ms`, opacity: edgeData.dimmed ? 0 : undefined }}
        />
      )}
    </g>
  );
}

export const LivingEdge = memo(LivingEdgeView);
