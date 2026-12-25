import { useEffect, useState } from "react";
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
  incidentDelay?: number;
  group: string | null;
  criticality: Criticality;
  flapping: boolean;
  category: string;
  application?: string;
  applicationNode?: boolean;
  memberIds?: string[];
  /** Effective health of every member service, worst first. */
  memberStatuses?: HealthStatus[];
  nodeKind?: "domain" | "application" | "component";
  role?: ComponentRole;
  roles?: ComponentRole[];
  explanation?: string;
  monitoredComponents?: number;
  unmonitoredComponents?: number;
  domainId?: string;
  /** Set on a domain or application while a status lens is active. */
  filterMatch?: { matching: number; total: number };
};

export type ServiceNode = Node<ServiceNodeData, "service">;

export const statusLabel = (status: HealthStatus) => statusText(status);
/** Splits "2/4 resolved · 2 unresolved · 1 incident" into separate chips. */
function factChips(text: string | undefined): string[] {
  return (text ?? "").split(" · ").map((part) => part.trim()).filter(Boolean);
}

/** More members than this no longer read as separate marks. */
const MEMBER_LIMIT = 16;

function memberText(statuses: HealthStatus[]): string {
  const healthy = statuses.filter((status) => status === "healthy").length;
  return healthy === statuses.length ? "Alles gezond" : `${healthy} van ${statuses.length} gezond`;
}

export function ServiceNodeView({ data }: NodeProps<ServiceNode>) {
  const kind = data.nodeKind ?? (data.applicationNode ? "application" : "component");
  const KindIcon = kind === "domain" ? Layers : kind === "application" ? Boxes : Box;
  const memberCount = data.memberIds?.length ?? 0;
  const kicker = kind === "component"
    ? `${data.role ?? data.category.replace("_", " ")} · ${data.kind.toUpperCase()}`
    : `${memberCount} ${memberCount === 1 ? "component" : "componenten"}`;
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
  // Keep the entry animation separate: ending a status signal must not
  // replay the entrance or remount handles under the user's pointer.
  const [signal, setSignal] = useState({ status: data.status, active: false, delay: 0, recovery: false });
  if (signal.status !== data.status) {
    const recovery = data.status === "healthy" && ["down", "degraded", "recovering"].includes(signal.status);
    setSignal({
      status: data.status,
      active: true,
      recovery,
      delay: recovery ? 0 : data.incidentDelay ?? 0,
    });
  }
  useEffect(() => {
    if (!signal.active) return;
    const timer = window.setTimeout(() => setSignal({ ...signal, active: false }), 1600 + signal.delay);
    return () => window.clearTimeout(timer);
  }, [signal]);
  return (
    <>
      <Handle type="target" position={Position.Left} />
      <div
        className={`service-node-body node-${kind} crit-${data.criticality}`}
        aria-label={`${data.name}, ${statusLabel(data.status)}${data.rootCause ? ", waarschijnlijke hoofdoorzaak" : ""}${data.filterMatch ? `, ${data.filterMatch.matching} van ${data.filterMatch.total} passen bij de lens` : ""}`}
      >
        {signal.active && (
          <span
            key={signal.status}
            className={`node-change signal-${signal.status}${signal.recovery ? " is-recovery" : ""}`}
            aria-hidden="true"
            style={{ animationDelay: `${signal.delay}ms` }}
          />
        )}
        <div className="node-head">
          <KindIcon className="node-kind-icon" size={13} aria-hidden="true" />
          <span className="node-kicker">{kicker}</span>
          {(data.criticality === "critical" || data.criticality === "high") && (
            <span className="node-crit">{data.criticality === "critical" ? "Kritiek" : "Hoog"}</span>
          )}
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
        <div className="node-foot" aria-hidden="true">
          {data.memberStatuses?.length ? (
            <span className="node-members">
              {data.memberStatuses.slice(0, MEMBER_LIMIT).map((status, index) => (
                <i key={index} className={`dist-${status}`} />
              ))}
            </span>
          ) : null}
          <span className="node-foot-text">
            {data.filterMatch ? (
              <><strong>{data.filterMatch.matching}</strong> van {data.filterMatch.total} in deze lens</>
            ) : data.memberStatuses?.length ? (
              memberText(data.memberStatuses)
            ) : data.latency != null ? (
              <><strong>{Math.round(data.latency)} ms</strong> responstijd</>
            ) : (
              "Geen responstijd gemeten"
            )}
          </span>
        </div>
        {/* Progressive disclosure: facts appear on hover, focus or selection. */}
        <div className="node-detail">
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
      </div>
      <Handle type="source" position={Position.Right} />
    </>
  );
}
