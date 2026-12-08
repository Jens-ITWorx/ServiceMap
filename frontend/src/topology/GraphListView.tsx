import type { Edge, Node } from "@xyflow/react";

import { StatusIcon } from "../components/StatusIcon";
import { statusLabel, type ServiceNodeData } from "./ServiceNode";

/** Spoken name for a graph node: what it is and how it is doing. */
export function nodeAriaLabel(data: ServiceNodeData): string {
  const kind =
    data.nodeKind === "domain" ? "Domein" : data.nodeKind === "application" ? "Applicatie" : "Service";
  const parts = [`${kind} ${data.name}`, statusLabel(data.status)];
  if (data.rootCause) parts.push("waarschijnlijke hoofdoorzaak");
  else if (data.impacted) parts.push("geraakt");
  if (data.latency != null) parts.push(`${Math.round(data.latency)} ms`);
  return parts.join(", ");
}

type Props = {
  nodes: Node[];
  edges: Edge[];
  onOpen: (node: Node) => void;
};

/**
 * Text alternative for the topology canvas (WCAG 1.1.1): every node with its
 * status and what it depends on, operable with the keyboard alone.
 */
export function GraphListView({ nodes, edges, onOpen }: Props) {
  const names = new Map(nodes.map((node) => [node.id, (node.data as ServiceNodeData).name]));
  // Edges point from a dependency to the service that uses it.
  const dependsOn = new Map<string, string[]>();
  for (const edge of edges) {
    const name = names.get(edge.source);
    if (!name) continue;
    dependsOn.set(edge.target, [...(dependsOn.get(edge.target) ?? []), name]);
  }
  const sorted = [...nodes].sort((a, b) =>
    (a.data as ServiceNodeData).name.localeCompare((b.data as ServiceNodeData).name),
  );
  return (
    <div className="graph-list" role="region" aria-label="Topologie als lijst">
      <ul>
        {sorted.map((node) => {
          const data = node.data as ServiceNodeData;
          const deps = dependsOn.get(node.id) ?? [];
          return (
            <li key={node.id} className={`status-${data.status}`}>
              <button className="ghost" onClick={() => onOpen(node)}>
                <span className="graph-list-status">
                  <StatusIcon status={data.status} /> {statusLabel(data.status)}
                </span>
                <strong>{data.name}</strong>
                {data.rootCause && <span className="graph-list-flag">Hoofdoorzaak</span>}
                {!data.rootCause && data.impacted && <span className="graph-list-flag">Geraakt</span>}
              </button>
              {deps.length > 0 && <small>Hangt af van {deps.join(", ")}</small>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
