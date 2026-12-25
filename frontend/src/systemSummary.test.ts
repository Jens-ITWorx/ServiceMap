import { describe, expect, it } from "vitest";

import type { HealthStatus, IncidentOverview, MonitoringState, ServiceSnapshot } from "./api";
import { STATUS_ORDER, MONITORING_ORDER, openIncidentText, systemSummary, systemVerdict } from "./systemSummary";

const snapshot = (
  id: string,
  effective: HealthStatus,
  direct: HealthStatus = effective,
  monitoring: MonitoringState = "active_probe",
) =>
  ({
    service: { id, name: id, monitoring_state: monitoring },
    latest_probe: null,
    effective_status: effective,
    direct_status: direct,
  }) as unknown as ServiceSnapshot;

const incident = (active: boolean, root: string, affected: string[]): IncidentOverview => ({
  generated_at: "2026-12-11T10:00:00Z",
  active,
  candidates: active
    ? [{ service_id: root, service_name: root, status: "down", reason: "geen afhankelijkheid uitgevallen", affected_service_ids: affected, affected_service_names: affected }]
    : [],
  degraded_service_ids: [],
  down_service_ids: active ? [root] : [],
  incidents: [],
});

describe("systemSummary", () => {
  it("keeps every distribution summing to the total", () => {
    const services = [
      snapshot("db", "down"),
      snapshot("api", "degraded", "healthy"),
      snapshot("web", "degraded", "healthy"),
      snapshot("cache", "healthy"),
      snapshot("worker", "unmonitored", "unmonitored", "unmonitored"),
      snapshot("dns", "maintenance"),
    ];
    const summary = systemSummary(services, incident(true, "db", ["api", "web", "ghost"]), true);
    const sum = (values: Record<string, number>) => Object.values(values).reduce((a, b) => a + b, 0);
    expect(summary.total).toBe(6);
    expect(sum(summary.byStatus)).toBe(6);
    expect(sum(summary.coverage)).toBe(6);
    expect(Object.keys(summary.byStatus)).toEqual(STATUS_ORDER);
    expect(Object.keys(summary.coverage)).toEqual(MONITORING_ORDER);
    expect(summary.problems).toBe(3);
    expect(summary.unresolved).toBe(2);
    expect(summary.resolved).toBe(4);
    // Unknown service ids from the incident are not counted.
    expect([...summary.impactIds].sort()).toEqual(["api", "db", "web"]);
    expect(summary.rootCauses[0]).toMatchObject({ name: "db", affected: 2 });
    expect(summary.tone).toBe("incident");
    expect(systemVerdict(summary)).toBe("1 hoofdoorzaak · 2 geraakt");
  });

  it("keeps an incident visible when the evidence about its root expired", () => {
    const open = { ...incident(false, "db", []), incidents: [{ id: "i", status: "open" }] } as unknown as IncidentOverview;
    const summary = systemSummary([snapshot("db", "unknown"), snapshot("web", "healthy")], open, true);
    expect(summary.tone).toBe("degraded");
    expect(systemVerdict(summary)).toBe("1 open incident · herstel niet bevestigd");
    expect(openIncidentText(systemSummary([snapshot("web", "healthy")], null, true))).toBe("Geen actief incident");
  });

  it("does not mistake maintenance for evidence of health", () => {
    const maintenance = snapshot("db", "maintenance");
    const solo = systemSummary([maintenance], null, true);
    expect(solo.resolved).toBe(0);
    expect(systemVerdict(solo)).toBe("Alle services in onderhoud");
    const mixed = systemSummary([maintenance, snapshot("web", "healthy")], null, true);
    expect(mixed.resolved).toBe(1);
    expect(systemVerdict(mixed)).toBe("1 gezond · 1 in onderhoud");
  });

  it("separates degraded, calm, unresolved, empty and loading", () => {
    expect(systemSummary([snapshot("a", "degraded")], null, true).tone).toBe("degraded");
    const calm = systemSummary([snapshot("a", "healthy"), snapshot("b", "unknown")], null, true);
    expect(calm.tone).toBe("calm");
    expect(systemVerdict(calm)).toBe("Geen problemen · 1 zonder bewijs");
    expect(systemSummary([snapshot("a", "unknown")], null, true).tone).toBe("unresolved");
    expect(systemSummary([], null, true).tone).toBe("empty");
    expect(systemSummary([], null, false).tone).toBe("loading");
  });
});
