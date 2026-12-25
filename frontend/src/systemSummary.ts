import type { HealthStatus, IncidentOverview, MonitoringState, ServiceSnapshot } from "./api";

/**
 * One source of truth for every count the shell shows: the header verdict,
 * the situation rail, the lens counters, the status strip and the overview.
 * Everything here is derived from API data; nothing is estimated.
 */

/** Display order for the status distribution: worst first, unresolved last. */
export const STATUS_ORDER: HealthStatus[] = [
  "down",
  "degraded",
  "recovering",
  "maintenance",
  "healthy",
  "unknown",
  "unmonitored",
];

export const MONITORING_ORDER: MonitoringState[] = [
  "active_probe",
  "docker_health",
  "appops_observation",
  "observed",
  "unmonitored",
  "disabled",
];

const PROBLEM: ReadonlySet<HealthStatus> = new Set(["down", "degraded", "recovering"]);
// Maintenance is an administrative state and does not prove availability.
export const UNRESOLVED: ReadonlySet<string> = new Set(["unknown", "unmonitored", "maintenance"]);

/** The system tone drives the ambient glow and the header verdict. */
export type SystemTone = "loading" | "empty" | "calm" | "unresolved" | "degraded" | "incident";

export type SystemSummary = {
  total: number;
  /** Effective status per service; the values sum to ``total``. */
  byStatus: Record<HealthStatus, number>;
  /** Down, degraded or recovering (effective status). */
  problems: number;
  /** Services whose direct health has no current evidence. */
  unresolved: number;
  resolved: number;
  /** Monitoring source per service; the values sum to ``total``. */
  coverage: Record<MonitoringState, number>;
  /** Incident records that are open or acknowledged. */
  activeIncidents: number;
  rootCauses: { serviceId: string; name: string; affected: number; reason: string }[];
  /** Root causes plus every affected dependant, without duplicates. */
  impactIds: Set<string>;
  tone: SystemTone;
};

export const effectiveStatusOf = (snapshot: ServiceSnapshot): HealthStatus =>
  snapshot.effective_status ?? snapshot.latest_probe?.status ?? "unknown";

const zeroed = <K extends string>(keys: readonly K[]): Record<K, number> =>
  Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;

export function systemSummary(
  services: ServiceSnapshot[],
  incident: IncidentOverview | null,
  loaded: boolean,
): SystemSummary {
  const byStatus = zeroed(STATUS_ORDER);
  const coverage = zeroed(MONITORING_ORDER);
  let unresolved = 0;
  for (const item of services) {
    const status = effectiveStatusOf(item);
    byStatus[status] = (byStatus[status] ?? 0) + 1;
    const state = item.service.monitoring_state;
    coverage[state] = (coverage[state] ?? 0) + 1;
    if (UNRESOLVED.has(item.direct_status ?? "unknown")) unresolved += 1;
  }
  const problems = STATUS_ORDER.filter((status) => PROBLEM.has(status))
    .reduce((sum, status) => sum + byStatus[status], 0);
  const known = new Set(services.map((item) => item.service.id));
  const rootCauses = (incident?.candidates ?? [])
    .filter((candidate) => known.has(candidate.service_id))
    .map((candidate) => ({
      serviceId: candidate.service_id,
      name: candidate.service_name,
      affected: candidate.affected_service_ids.filter((id) => known.has(id)).length,
      reason: candidate.reason,
    }));
  const impactIds = new Set<string>();
  for (const candidate of incident?.candidates ?? []) {
    if (known.has(candidate.service_id)) impactIds.add(candidate.service_id);
    for (const id of candidate.affected_service_ids) if (known.has(id)) impactIds.add(id);
  }
  const activeIncidents = (incident?.incidents ?? []).filter((item) => item.status !== "resolved").length;
  const total = services.length;
  const tone: SystemTone = !loaded
    ? "loading"
    : total === 0
      ? "empty"
      : incident?.active || byStatus.down > 0
        ? "incident"
        : byStatus.degraded + byStatus.recovering > 0 || activeIncidents > 0
          ? "degraded"
          : unresolved === total
            ? "unresolved"
            : "calm";
  return {
    total,
    byStatus,
    problems,
    unresolved,
    resolved: total - unresolved,
    coverage,
    activeIncidents,
    rootCauses,
    impactIds,
    tone,
  };
}

/**
 * Text for "no current root cause". An incident stays open when the evidence
 * about its root expires, and then it must not read as "no active incident".
 */
export function openIncidentText(summary: SystemSummary): string {
  const count = summary.activeIncidents;
  if (!count) return "Geen actief incident";
  return `${count} ${count === 1 ? "open incident" : "open incidenten"} · herstel niet bevestigd`;
}

/** Short Dutch verdict for the header; always backed by the counts above. */
export function systemVerdict(summary: SystemSummary): string {
  switch (summary.tone) {
    case "loading":
      return "Toestand laden";
    case "empty":
      return "Nog geen services";
    case "incident": {
      const roots = summary.rootCauses.length;
      if (roots) {
        const affected = summary.impactIds.size - roots;
        return `${roots} ${roots === 1 ? "hoofdoorzaak" : "hoofdoorzaken"} · ${affected} geraakt`;
      }
      return `${summary.byStatus.down} uitgevallen`;
    }
    case "degraded":
      if (!summary.problems) return openIncidentText(summary);
      return `${summary.problems} ${summary.problems === 1 ? "service vraagt" : "services vragen"} aandacht`;
    case "unresolved":
      if (summary.byStatus.maintenance === summary.total) return "Alle services in onderhoud";
      return "Geen actueel gezondheidsbewijs";
    case "calm":
      if (summary.byStatus.maintenance) {
        const { healthy, maintenance } = summary.byStatus;
        const other = summary.unresolved - maintenance;
        const counts = `${healthy} gezond · ${maintenance} in onderhoud`;
        return other > 0 ? `${counts} · ${other} zonder bewijs` : counts;
      }
      return summary.unresolved
        ? `Geen problemen · ${summary.unresolved} zonder bewijs`
        : "Alle services gezond";
  }
}
