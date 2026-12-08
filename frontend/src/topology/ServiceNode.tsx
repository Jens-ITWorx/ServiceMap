import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";

import { Box, Boxes, Crosshair, Layers } from "lucide-react";

import { StatusIcon } from "../components/StatusIcon";
import { criticalityText, statusText } from "../labels";

import type {
  ComponentRole,
  Criticality,
  HealthStatus,
  ServiceKind,
} from "../api";

export type ServiceNodeData = {
  name: string;
  status: HealthStatus;
  kind: ServiceKind;
  latency: number | null;
  dependencyCount: number;
  rootCause: boolean;
  impacted: boolean;
  group: string | null;
  criticality: Criticality;
  flapping: boolean;
  category: string;
  application?: string;
  applicationNode?: boolean;
  memberIds?: string[];
  nodeKind?: "domain" | "application" | "component";
  role?: ComponentRole;
  roles?: ComponentRole[];
  explanation?: string;
  monitoredComponents?: number;
  unmonitoredComponents?: number;
  domainId?: string;
};

export type ServiceNode = Node<ServiceNodeData, "service">;

export const statusLabel = (status: HealthStatus) => statusText(status);
/** Splits "2/4 resolved · 2 unresolved · 1 incident" into separate chips. */
function factChips(text: string | undefined): string[] {
  return (text ?? "").split(" · ").map((part) => part.trim()).filter(Boolean);
}

export function ServiceNodeView({ data }: NodeProps<ServiceNode>) {
  const kind = data.nodeKind ?? (data.applicationNode ? "application" : "component");
  const KindIcon = kind === "domain" ? Layers : kind === "application" ? Boxes : Box;
  const memberCount = data.memberIds?.length ?? 0;
  const kicker =
    kind === "domain"
      ? `Domein · ${memberCount} ${memberCount === 1 ? "component" : "componenten"}`
      : kind === "application"
        ? `Applicatie · ${memberCount} ${memberCount === 1 ? "component" : "componenten"}`
        : `${data.role ?? data.category.replace("_", " ")} · ${data.kind.toUpperCase()}`;
  const chips =
    kind === "domain"
      ? factChips(data.explanation)
      : kind === "application"
        ? [`${data.monitoredComponents ?? 0} beoordeeld`, `${data.unmonitoredComponents ?? 0} zonder bewijs`]
        : [
            ...(data.latency != null ? [`${data.latency} ms`] : []),
            `${data.dependencyCount} ${data.dependencyCount === 1 ? "afhankelijkheid" : "afhankelijkheden"}`,
          ];
  const note = kind === "domain" ? null : data.explanation;
  return (
    <>
      <Handle type="target" position={Position.Left} />
      <div
        className={`service-node-body node-${kind}`}
        aria-label={`${data.name}, ${statusLabel(data.status)}${data.rootCause ? ", waarschijnlijke hoofdoorzaak" : ""}`}
      >
        <div className="node-head">
          <KindIcon className="node-kind-icon" size={13} aria-hidden="true" />
          <span className="node-kicker">{kicker}</span>
        </div>
        <strong className="node-name">{data.name}</strong>
        <div className="node-state">
          <span className={`node-status status-${data.status}`}>
            <StatusIcon status={data.status} />
            {statusLabel(data.status)}
          </span>
          {data.rootCause && (
            <span className="node-flag root-cause-badge">
              <Crosshair size={12} aria-hidden="true" />
              Hoofdoorzaak
            </span>
          )}
          {!data.rootCause && data.impacted && <span className="node-flag impacted-badge">Geraakt</span>}
          {data.flapping && <span className="node-flag flap-badge">Wisselvallig</span>}
        </div>
        {kind === "application" && data.roles?.length ? (
          <span className="app-micro-topology" aria-label={`Componentrollen: ${data.roles.join(", ")}`}>
            {data.roles.slice(0, 5).map((role) => (
              <i key={role} className={`role-${role}`}>
                {role.slice(0, 1).toUpperCase()}
              </i>
            ))}
          </span>
        ) : null}
        <div className="node-chips">
          <span className={`node-chip criticality-${data.criticality}`}>{criticalityText(data.criticality)}</span>
          {chips.map((chip) => (
            <span key={chip} className={`node-chip${/incident/.test(chip) ? " node-chip-alert" : ""}`}>
              {chip}
            </span>
          ))}
        </div>
        {note && <small className="node-note">{note}</small>}
      </div>
      <Handle type="source" position={Position.Right} />
    </>
  );
}
