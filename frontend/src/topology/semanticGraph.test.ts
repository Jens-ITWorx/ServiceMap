import { describe, expect, it } from "vitest";

import type { HealthStatus, SemanticTopology } from "../api";
import { matchesStatusFilter, semanticTopologyGraph } from "./semanticGraph";

function component(id: string, application: string, status: HealthStatus, dependencies: string[] = []) {
  return {
    service_id: id,
    name: id.toUpperCase(),
    kind: "http" as const,
    application_id: application,
    domain_id: "platform",
    role: "api" as const,
    direct_status: status,
    effective_status: status,
    unknown_reason: null,
    runtime_state: "running",
    runtime_health: status,
    monitoring_state: "active_probe" as const,
    latest_latency_ms: null,
    dependency_ids: dependencies,
    dependent_ids: [],
    root_cause: false,
    affected: false,
  };
}

function topology(): SemanticTopology {
  return {
    generated_at: "2026-11-17T12:00:00Z",
    domains: [],
    applications: [],
    components: [
      component("api", "shop", "healthy", ["db"]),
      component("db", "shop", "degraded"),
      component("worker", "shop", "down", ["db"]),
      component("cache", "shop", "recovering"),
    ],
    relations: [],
    monitoring_coverage: {},
  } as unknown as SemanticTopology;
}

describe("semantic topology filters and facts", () => {
  it("shows maintenance in the evidence gap filter, separate from failures", () => {
    expect(matchesStatusFilter("maintenance", "unresolved")).toBe(true);
    expect(matchesStatusFilter("maintenance", "problems")).toBe(false);
    expect(matchesStatusFilter("maintenance", "maintenance")).toBe(true);
  });

  it("'problems' covers down, degraded and recovering", () => {
    expect(["down", "degraded", "recovering"].every((status) => matchesStatusFilter(status, "problems"))).toBe(true);
    expect(matchesStatusFilter("healthy", "problems")).toBe(false);
    const graph = semanticTopologyGraph(topology(), "components", "shop", false, "", "problems");
    expect(graph.nodes.map((node) => node.id).sort()).toEqual(["cache", "db", "worker"]);
  });

  it("applies per-service attribute filters and real criticality/flapping", () => {
    const graph = semanticTopologyGraph(topology(), "components", "shop", false, "", "all", {
      serviceFacts: (id) => (id === "db" ? { criticality: "critical", flapping: true } : { criticality: "low", flapping: false }),
      serviceFilter: (id) => id !== "cache",
    });
    expect(graph.nodes.map((node) => node.id).sort()).toEqual(["api", "db", "worker"]);
    const db = graph.nodes.find((node) => node.id === "db");
    expect(db?.data.criticality).toBe("critical");
    expect(db?.data.flapping).toBe(true);
    expect(graph.nodes.find((node) => node.id === "api")?.data.criticality).toBe("low");
  });

  it("draws relations dependency -> dependent and counts nothing hidden at component level", () => {
    const graph = semanticTopologyGraph(topology(), "components", "shop", false, "", "all");
    expect(graph.edges.map((edge) => `${edge.source}->${edge.target}`).sort()).toEqual(["db->api", "db->worker"]);
    expect(graph.hiddenEdgeCount).toBe(0);
  });

  it("selects aggregates by member status, so a lens count never yields an empty map", () => {
    const base = topology();
    const withDomain = {
      ...base,
      domains: [
        {
          id: "platform", name: "Platform", status: "down", root_cause: false, affected: true,
          application_ids: ["shop"], application_count: 1, resolved_application_count: 1,
          unresolved_application_count: 0, incident_count: 0,
        },
      ],
      applications: [{ id: "shop", name: "Shop", domain_id: "platform", component_ids: ["api", "db", "worker", "cache"] }],
    } as unknown as SemanticTopology;
    const healthy = semanticTopologyGraph(withDomain, "domains", null, false, "", "healthy");
    expect(healthy.nodes.map((node) => node.id)).toEqual(["platform"]);
    expect(healthy.nodes[0].data.filterMatch).toEqual({ matching: 1, total: 4 });
    const problems = semanticTopologyGraph(withDomain, "domains", null, false, "", "problems");
    expect(problems.nodes[0].data.filterMatch).toEqual({ matching: 3, total: 4 });
    const unfiltered = semanticTopologyGraph(withDomain, "domains", null, false, "", "all");
    expect(unfiltered.nodes[0].data.filterMatch).toBeUndefined();
  });
});
