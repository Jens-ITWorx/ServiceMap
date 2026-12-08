import { describe, expect, it } from "vitest";

import {
  applicationEdges,
  applicationTopologyLayout,
} from "./App";
import type { SemanticTopology, ServiceSnapshot } from "./api";
import { semanticTopologyGraph } from "./topology/semanticGraph";

function component(application: string, number: number): ServiceSnapshot {
  const id = `${application}-${number}`;
  return {
    service: {
      id,
      name: `${application} component ${number}`,
      kind: "http",
      url: null,
      host: null,
      port: null,
      depends_on:
        number === 0 && application !== "Application 0"
          ? [`Application ${Number(application.split(" ")[1]) - 1}-0`]
          : [],
      description: null,
      tags: [],
      group: application,
      environment: "production",
      owner: null,
      enabled: true,
      monitoring_enabled: false,
      monitoring_state: "unmonitored",
      probe_source: "container_internal",
      probe_reachability: "internal_only",
      probe_confidence: "low",
      runtime_state: "running",
      runtime_health: null,
      application,
      domain: null,
      component_role: "unknown",
      application_locked: false,
      domain_locked: false,
      component_role_locked: false,
      criticality: "medium",
      category: "application",
      visibility: "visible",
      lifecycle: "active",
      source_type: "docker",
      source_ref: `docker:name:${id}`,
      first_seen_at: null,
      last_seen_at: null,
      last_discovery_status: "running",
      container_image: null,
      compose_project: null,
      layout_x: null,
      layout_y: null,
      layout_pinned: false,
      interval_seconds: null,
      timeout_seconds: null,
      retries: null,
      failure_threshold: 1,
      recovery_threshold: 1,
      expected_status_min: null,
      expected_status_max: null,
      availability_target: null,
      maintenance_enabled: false,
      maintenance_reason: null,
      state: "unmonitored",
      failure_streak: 0,
      recovery_streak: 0,
      flapping: false,
      flap_count: 0,
      last_state_change_at: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
    latest_probe: null,
    availability_24h: null,
    direct_status: "unmonitored",
    dependency_status: "healthy",
    effective_status: "unmonitored",
    flapping: false,
    flap_count: 0,
    next_probe_at: null,
    dependents: [],
    sources: [],
    evidence: [],
    health_evidence: [],
    health_resolution: {
      status: "unknown",
      selected_evidence_id: null,
      selected_provider: null,
      confidence: null,
      reason_code: "no_current_component_evidence",
      explanation: "No current component-scoped health evidence is available.",
      conflict: false,
      evidence: [],
    },
  };
}

describe("application topology layout", () => {
  it("collapses 150 components into a deterministic 25-application landscape", () => {
    const services = Array.from({ length: 25 }, (_, app) =>
      Array.from({ length: 6 }, (_, componentNumber) =>
        component(`Application ${app}`, componentNumber),
      ),
    ).flat();

    const nodes = applicationTopologyLayout(services);
    const edges = applicationEdges(services, "landscape", new Set());

    expect(nodes).toHaveLength(25);
    expect(edges).toHaveLength(24);
    expect(
      new Set(nodes.map((node) => `${node.position.x}:${node.position.y}`))
        .size,
    ).toBe(25);
  });

  it("keeps unrelated singleton applications distinct instead of grouping them by category", () => {
    const services = Array.from({ length: 40 }, (_, app) =>
      component(`Singleton ${app}`, 0),
    );

    const nodes = applicationTopologyLayout(services);
    const edges = applicationEdges(services, "landscape", new Set());

    expect(nodes).toHaveLength(40);
    expect(new Set(nodes.map((node) => node.data.name)).size).toBe(40);
    expect(nodes.every((node) => node.data.memberIds?.length === 1)).toBe(true);
    expect(edges).toHaveLength(0);
  });

  it("balances a large independent application landscape into readable columns", () => {
    const services = Array.from({ length: 40 }, (_, app) => [
      component(`Stack ${app}`, 0),
      component(`Stack ${app}`, 1),
    ]).flat();

    const nodes = applicationTopologyLayout(services);

    expect(nodes).toHaveLength(40);
    expect(new Set(nodes.map((node) => node.position.y)).size).toBe(5);
    expect(new Set(nodes.map((node) => node.position.x)).size).toBe(8);
  });

  it("keeps a 500-component inventory bounded to its application-level nodes", () => {
    const services = Array.from({ length: 100 }, (_, app) =>
      Array.from({ length: 5 }, (_, componentNumber) =>
        component(`Application ${app}`, componentNumber),
      ),
    ).flat();

    const nodes = applicationTopologyLayout(services);
    const edges = applicationEdges(services, "landscape", new Set());

    expect(nodes).toHaveLength(100);
    expect(new Set(nodes.map((node) => node.id)).size).toBe(100);
    expect(edges).toHaveLength(99);
  });

  it("marks only the exact root-cause component, not its healthy siblings", () => {
    const topology: SemanticTopology = {
      generated_at: "2026-09-13T12:00:00Z",
      domains: [],
      applications: [],
      components: [
        {
          service_id: "postgres",
          name: "PostgreSQL",
          kind: "tcp",
          application_id: "data",
          domain_id: "data-domain",
          role: "database",
          direct_status: "down",
          effective_status: "down",
          unknown_reason: null,
          runtime_state: "running",
          runtime_health: "down",
          monitoring_state: "active_probe",
          latest_latency_ms: null,
          dependency_ids: [],
          dependent_ids: ["api"],
          root_cause: true,
          affected: false,
        },
        {
          service_id: "redis",
          name: "Redis",
          kind: "tcp",
          application_id: "data",
          domain_id: "data-domain",
          role: "cache",
          direct_status: "healthy",
          effective_status: "healthy",
          unknown_reason: null,
          runtime_state: "running",
          runtime_health: "healthy",
          monitoring_state: "active_probe",
          latest_latency_ms: 11,
          dependency_ids: [],
          dependent_ids: ["api"],
          root_cause: false,
          affected: false,
        },
      ],
      relations: [],
      monitoring_coverage: { active_probe: 2 },
    };

    const graph = semanticTopologyGraph(
      topology,
      "components",
      "data",
      false,
      "",
      "all",
    );

    expect(graph.nodes.find((node) => node.id === "postgres")?.data.rootCause).toBe(true);
    expect(graph.nodes.find((node) => node.id === "redis")?.data.rootCause).toBe(false);
  });
});
