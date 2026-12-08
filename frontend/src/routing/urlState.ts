/**
 * Shareable URL state for the single-page app.
 *
 * Hash routing (``#/services?service=…``) works in both deployments without
 * a server-side SPA fallback: the Unraid image serves the bundle from
 * FastAPI StaticFiles, where a path route would 404 on refresh.
 *
 * Navigation (workspace, selection, incident, topology level, snapshot)
 * creates a history entry so Back/Forward move through it. Filters and the
 * search text replace the current entry so Back does not replay keystrokes.
 */

import type { TopologyLocation } from "../topologyNavigation";

export const PANELS = [
  "overview",
  "topology",
  "incidents",
  "services",
  "discovery",
  "changes",
  "activity",
  "config",
  "settings",
] as const;
export type Panel = (typeof PANELS)[number];

export type UrlFilters = {
  search: string;
  status: string;
  monitoring: string;
  group: string;
  environment: string;
  criticality: string;
  domain: string;
  application: string;
  lifecycle: string;
  mode: string;
};

export type UrlState = {
  panel: Panel;
  serviceId: string | null;
  edgeId: string | null;
  incidentId: string | null;
  snapshotId: string | null;
  topology: TopologyLocation;
  filters: UrlFilters;
};

export const DEFAULT_FILTERS: UrlFilters = {
  search: "",
  status: "all",
  monitoring: "all",
  group: "all",
  environment: "all",
  criticality: "all",
  domain: "all",
  application: "all",
  lifecycle: "all",
  mode: "landscape",
};

const FILTER_PARAMS: Record<keyof UrlFilters, string> = {
  search: "q",
  status: "status",
  monitoring: "monitoring",
  group: "group",
  environment: "env",
  criticality: "criticality",
  domain: "domain",
  application: "application",
  lifecycle: "lifecycle",
  mode: "mode",
};

export const defaultUrlState = (): UrlState => ({
  panel: "topology",
  serviceId: null,
  edgeId: null,
  incidentId: null,
  snapshotId: null,
  topology: { level: "domains", domainId: null, applicationId: null },
  filters: { ...DEFAULT_FILTERS },
});

const isPanel = (value: string): value is Panel => (PANELS as readonly string[]).includes(value);

function bounded(value: string | null, max = 200): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= max ? trimmed : null;
}

/** Parse ``#/panel?key=value``; anything unknown falls back to defaults. */
export function parseUrlState(hash: string): UrlState {
  const state = defaultUrlState();
  const raw = hash.replace(/^#/, "");
  const [path, query = ""] = raw.split("?", 2);
  const panel = path.replace(/^\/+/, "").split("/")[0];
  if (isPanel(panel)) state.panel = panel;
  const params = new URLSearchParams(query);

  state.serviceId = bounded(params.get("service"));
  state.edgeId = bounded(params.get("edge"));
  state.incidentId = bounded(params.get("incident"));
  state.snapshotId = bounded(params.get("snapshot"));

  const domainId = bounded(params.get("in_domain"));
  const applicationId = bounded(params.get("in_app"));
  if (applicationId) state.topology = { level: "components", domainId, applicationId };
  else if (domainId) state.topology = { level: "applications", domainId, applicationId: null };

  for (const [key, param] of Object.entries(FILTER_PARAMS) as [keyof UrlFilters, string][]) {
    const value = params.get(param);
    if (value !== null) state.filters[key] = value.slice(0, 200);
  }
  return state;
}

/** Serialize to ``#/panel?…``, omitting defaults so links stay short. */
export function serializeUrlState(state: UrlState): string {
  const params = new URLSearchParams();
  if (state.serviceId) params.set("service", state.serviceId);
  if (state.edgeId) params.set("edge", state.edgeId);
  if (state.incidentId) params.set("incident", state.incidentId);
  if (state.snapshotId) params.set("snapshot", state.snapshotId);
  if (state.topology.level !== "domains" && state.topology.domainId)
    params.set("in_domain", state.topology.domainId);
  if (state.topology.level === "components" && state.topology.applicationId)
    params.set("in_app", state.topology.applicationId);
  for (const [key, param] of Object.entries(FILTER_PARAMS) as [keyof UrlFilters, string][]) {
    if (state.filters[key] !== DEFAULT_FILTERS[key]) params.set(param, state.filters[key]);
  }
  const query = params.toString();
  return `#/${state.panel}${query ? `?${query}` : ""}`;
}

/**
 * The part of the state that deserves its own history entry. Two states
 * with the same key differ only in filters and replace each other.
 */
export function navigationKey(state: UrlState): string {
  return JSON.stringify([
    state.panel,
    state.serviceId,
    state.edgeId,
    state.incidentId,
    state.snapshotId,
    state.topology.level,
    state.topology.domainId,
    state.topology.applicationId,
  ]);
}
