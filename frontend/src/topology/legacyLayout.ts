import { MarkerType, type Edge } from "@xyflow/react";

import type { HealthStatus, ServiceSnapshot } from "../api";
import type { ServiceNode } from "./ServiceNode";

export type LegacyTopologyMode = "landscape" | "dependencies" | "impact";

const effectiveStatus = (snapshot: ServiceSnapshot): HealthStatus =>
  snapshot.effective_status ?? snapshot.latest_probe?.status ?? "unknown";

export function topologyLayout(
  services: ServiceSnapshot[],
  rootCauseId: string | null = null,
  impactedIds: Set<string> = new Set(),
): ServiceNode[] {
  const byId = new Map(services.map((item) => [item.service.id, item]));
  const memo = new Map<string, number>();
  const levelOf = (id: string, visiting = new Set<string>()): number => {
    if (memo.has(id)) return memo.get(id) ?? 0;
    if (visiting.has(id)) return 0;
    const snapshot = byId.get(id);
    if (!snapshot || snapshot.service.depends_on.length === 0) {
      memo.set(id, 0);
      return 0;
    }
    const next = new Set(visiting);
    next.add(id);
    const level =
      1 +
      Math.max(
        0,
        ...snapshot.service.depends_on.map((dependency) =>
          levelOf(dependency, next),
        ),
      );
    memo.set(id, level);
    return level;
  };
  const grouped = new Map<number, ServiceSnapshot[]>();
  const dependentCount = new Map<string, number>();
  for (const snapshot of services) {
    const level = levelOf(snapshot.service.id);
    grouped.set(level, [...(grouped.get(level) ?? []), snapshot]);
    for (const dependencyId of snapshot.service.depends_on)
      dependentCount.set(
        dependencyId,
        (dependentCount.get(dependencyId) ?? 0) + 1,
      );
  }
  const nodes: ServiceNode[] = [];
  for (const [level, items] of [...grouped.entries()].sort(
    ([a], [b]) => a - b,
  )) {
    items.sort((a, b) => {
      if (level === 0) {
        const fanout =
          (dependentCount.get(b.service.id) ?? 0) -
          (dependentCount.get(a.service.id) ?? 0);
        if (fanout) return fanout;
      }
      return `${a.service.group ?? ""}-${a.service.name}`.localeCompare(
        `${b.service.group ?? ""}-${b.service.name}`,
      );
    });
    const rowSpacing = items.length > 4 ? 92 : 118;
    items.forEach((snapshot, index) => {
      const status = effectiveStatus(snapshot);
      nodes.push({
        id: snapshot.service.id,
        type: "service",
        position:
          snapshot.service.layout_pinned &&
          snapshot.service.layout_x != null &&
          snapshot.service.layout_y != null
            ? { x: snapshot.service.layout_x, y: snapshot.service.layout_y }
            : {
                x: level * 224,
                y: (index - (items.length - 1) / 2) * rowSpacing,
              },
        selected: snapshot.service.id === rootCauseId,
        data: {
          name: snapshot.service.name,
          status,
          kind: snapshot.service.kind,
          latency: snapshot.latest_probe?.latency_ms ?? null,
          dependencyCount: snapshot.service.depends_on.length,
          rootCause: snapshot.service.id === rootCauseId,
          impacted: impactedIds.has(snapshot.service.id),
          group: snapshot.service.group,
          criticality: snapshot.service.criticality,
          flapping: snapshot.flapping,
          category: snapshot.service.category,
        },
        className: `service-node status-${status}`,
      });
    });
  }
  return nodes;
}

const statusRank: Record<HealthStatus, number> = {
  down: 6,
  degraded: 5,
  recovering: 4,
  healthy: 3,
  unknown: 2,
  unmonitored: 1,
  maintenance: 0,
};

export const applicationName = (snapshot: ServiceSnapshot) =>
  snapshot.service.application ||
  snapshot.service.compose_project ||
  snapshot.service.name;

const LANDSCAPE_ROWS_PER_COLUMN = 5;

/**
 * Keep the landscape legible on hosts where discovery finds many one-container
 * applications. Application identity must never fall back to a shared
 * category bucket: two independent containers are still two applications.
 */
export function landscapeGroups(
  services: ServiceSnapshot[],
  _rootCauseId: string | null = null,
  _impactedIds: Set<string> = new Set(),
): Map<string, ServiceSnapshot[]> {
  const applications = new Map<string, ServiceSnapshot[]>();
  for (const snapshot of services) {
    const name = applicationName(snapshot);
    applications.set(name, [...(applications.get(name) ?? []), snapshot]);
  }
  return applications;
}

function landscapeGroupForService(
  services: ServiceSnapshot[],
  rootCauseId: string | null,
  impactedIds: Set<string>,
): Map<string, string> {
  const result = new Map<string, string>();
  for (const [name, members] of landscapeGroups(
    services,
    rootCauseId,
    impactedIds,
  )) {
    for (const member of members) result.set(member.service.id, name);
  }
  return result;
}

export function applicationTopologyLayout(
  services: ServiceSnapshot[],
  rootCauseId: string | null = null,
  impactedIds: Set<string> = new Set(),
): ServiceNode[] {
  const groups = landscapeGroups(services, rootCauseId, impactedIds);
  const appForService = landscapeGroupForService(
    services,
    rootCauseId,
    impactedIds,
  );
  const dependencies = new Map<string, Set<string>>();
  for (const [application, members] of groups) {
    const linked = new Set<string>();
    for (const member of members)
      for (const dependency of member.service.depends_on) {
        const target = appForService.get(dependency);
        if (target && target !== application) linked.add(target);
      }
    dependencies.set(application, linked);
  }
  const levels = new Map<string, number>();
  const levelOf = (
    application: string,
    visiting = new Set<string>(),
  ): number => {
    if (levels.has(application)) return levels.get(application) ?? 0;
    if (visiting.has(application)) return 0;
    const next = new Set(visiting);
    next.add(application);
    const level =
      1 +
      Math.max(
        -1,
        ...[...(dependencies.get(application) ?? [])].map((item) =>
          levelOf(item, next),
        ),
      );
    levels.set(application, Math.max(0, level));
    return Math.max(0, level);
  };
  const byLevel = new Map<number, string[]>();
  for (const name of groups.keys()) {
    const level = levelOf(name);
    byLevel.set(level, [...(byLevel.get(level) ?? []), name]);
  }
  const nodes: ServiceNode[] = [];
  let levelOffset = 0;
  for (const [, names] of [...byLevel.entries()].sort(
    ([a], [b]) => a - b,
  )) {
    names.sort((a, b) => a.localeCompare(b));
    const columns = Math.ceil(names.length / LANDSCAPE_ROWS_PER_COLUMN);
    names.forEach((name, index) => {
      const members = groups.get(name) ?? [];
      const primary =
        members.find((item) => item.service.id === rootCauseId) ??
        members.sort(
          (a, b) =>
            statusRank[effectiveStatus(b)] - statusRank[effectiveStatus(a)],
        )[0];
      const aggregate =
        members
          .map(effectiveStatus)
          .sort((a, b) => statusRank[b] - statusRank[a])[0] ?? "unmonitored";
      const rootCause = members.some((item) => item.service.id === rootCauseId);
      const impacted = members.some((item) => impactedIds.has(item.service.id));
      const column = Math.floor(index / LANDSCAPE_ROWS_PER_COLUMN);
      const rowsInColumn = Math.min(
        LANDSCAPE_ROWS_PER_COLUMN,
        names.length - column * LANDSCAPE_ROWS_PER_COLUMN,
      );
      const row = index % LANDSCAPE_ROWS_PER_COLUMN;
      nodes.push({
        id: `app:${name}`,
        type: "service",
        position: {
          x: levelOffset + column * 270,
          y: (row - (rowsInColumn - 1) / 2) * 138,
        },
        selected: rootCause,
        data: {
          name,
          status: aggregate,
          kind: primary?.service.kind ?? "tcp",
          latency: primary?.latest_probe?.latency_ms ?? null,
          dependencyCount: dependencies.get(name)?.size ?? 0,
          rootCause,
          impacted,
          group: name,
          criticality: primary?.service.criticality ?? "medium",
          flapping: members.some((item) => item.flapping),
          category: primary?.service.category ?? "unknown",
          application: name,
          applicationNode: true,
          memberIds: members.map((item) => item.service.id),
        },
        className: `service-node application-node status-${aggregate}`,
      });
    });
    levelOffset += columns * 270 + 105;
  }
  return nodes;
}

export function applicationEdges(
  services: ServiceSnapshot[],
  mode: LegacyTopologyMode,
  impactedIds: Set<string>,
  rootCauseId: string | null = null,
): Edge[] {
  const apps = landscapeGroupForService(services, rootCauseId, impactedIds);
  const dedupe = new Set<string>();
  return services.flatMap((snapshot) =>
    snapshot.service.depends_on.flatMap((dependencyId) => {
      const sourceApp = apps.get(dependencyId);
      const targetApp = apps.get(snapshot.service.id);
      if (!sourceApp || !targetApp || sourceApp === targetApp) return [];
      const id = `app:${sourceApp}->app:${targetApp}`;
      if (dedupe.has(id)) return [];
      dedupe.add(id);
      const impacted = impactedIds.has(snapshot.service.id);
      return [
        {
          id,
          source: `app:${sourceApp}`,
          target: `app:${targetApp}`,
          className: `edge-${effectiveStatus(snapshot)}${mode === "impact" && !impacted ? " edge-dimmed" : ""}`,
          markerEnd: { type: MarkerType.ArrowClosed },
        },
      ];
    }),
  );
}
