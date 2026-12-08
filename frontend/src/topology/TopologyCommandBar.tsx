import type { Dispatch, SetStateAction } from "react";

import type { Criticality, HealthStatus, MonitoringState } from "../api";
import { MONITORING_LABELS, criticalityText, lifecycleText, modeText, statusText } from "../labels";
import {
  domainLocation,
  isTopologyRoot,
  topologyRoot,
  topologyUp,
  type TopologyLocation,
} from "../topologyNavigation";

export type TopologyMode = "landscape" | "dependencies" | "impact";
export type FilterStatus = "all" | "unresolved" | "problems" | HealthStatus;
export type MonitoringFilter = "all" | MonitoringState;

type TopologyCommandBarProps = {
  location: TopologyLocation;
  setLocation: Dispatch<SetStateAction<TopologyLocation>>;
  selectedDomain: { id: string; name: string } | null;
  selectedApplication: { name: string } | null;
  mode: TopologyMode;
  setMode: (mode: TopologyMode) => void;
  setImpact: (enabled: boolean) => void;
  showImpact: boolean;
  search: string;
  setSearch: (value: string) => void;
  statusFilter: FilterStatus;
  setStatusFilter: (value: FilterStatus) => void;
  monitoringFilter: MonitoringFilter;
  setMonitoringFilter: (value: MonitoringFilter) => void;
  groupFilter: string;
  environmentFilter: string;
  setEnvironmentFilter: (value: string) => void;
  criticalityFilter: string;
  setCriticalityFilter: (value: string) => void;
  domainFilter: string;
  setDomainFilter: (value: string) => void;
  applicationFilter: string;
  setApplicationFilter: (value: string) => void;
  lifecycleFilter: string;
  setLifecycleFilter: (value: string) => void;
  filtersOpen: boolean;
  setFiltersOpen: (value: boolean) => void;
  domains: string[];
  applications: string[];
  environments: string[];
  activeFilters: Array<{ label: string; value: string; clear: () => void }>;
  onFit?: () => void;
  onArrange?: () => void;
  inspectorOpen: boolean;
  onToggleInspector?: () => void;
};

export function TopologyCommandBar({
  location,
  setLocation,
  selectedDomain,
  selectedApplication,
  mode,
  setMode,
  setImpact,
  showImpact,
  search,
  setSearch,
  statusFilter,
  setStatusFilter,
  monitoringFilter,
  setMonitoringFilter,
  groupFilter,
  environmentFilter,
  setEnvironmentFilter,
  criticalityFilter,
  setCriticalityFilter,
  domainFilter,
  setDomainFilter,
  applicationFilter,
  setApplicationFilter,
  lifecycleFilter,
  setLifecycleFilter,
  filtersOpen,
  setFiltersOpen,
  domains,
  applications,
  environments,
  activeFilters,
  onFit,
  onArrange,
  inspectorOpen,
  onToggleInspector,
}: TopologyCommandBarProps) {
  const activeFilterCount = [
    statusFilter,
    monitoringFilter,
    groupFilter,
    environmentFilter,
    criticalityFilter,
    domainFilter,
    applicationFilter,
    lifecycleFilter,
  ].filter((value) => value !== "all").length;
  return (
    <section className="topology-command-bar" aria-label="Topologieopdrachten">
      <div className="topology-breadcrumbs" aria-label="Topologiehiërarchie">
        {!isTopologyRoot(location) && (
          <button
            className="ghost compact-button"
            onClick={() => setLocation((current) => topologyUp(current))}
          >
            ← Terug
          </button>
        )}
        <button className="text-button" onClick={() => setLocation(topologyRoot())}>
          Infrastructuur
        </button>
        {selectedDomain && (
          <>
            <span>›</span>
            <button
              className="text-button"
              onClick={() => setLocation(domainLocation(selectedDomain.id))}
            >
              {selectedDomain.name}
            </button>
          </>
        )}
        {selectedApplication && (
          <>
            <span>›</span>
            <span>{selectedApplication.name}</span>
          </>
        )}
      </div>
      <div className="topology-command-actions">
        {(["landscape", "dependencies", "impact"] as TopologyMode[])
          .filter((candidate) => candidate !== "impact" || showImpact)
          .map((candidate) => (
            <button
              key={candidate}
              className={mode === candidate ? "active compact-button" : "ghost compact-button"}
              onClick={() => {
                setMode(candidate);
                setImpact(candidate === "impact");
              }}
            >
              {candidate === "impact"
                ? "Impact"
                : modeText(candidate)}
            </button>
          ))}
        <input
          aria-label="Topologie doorzoeken"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Topologie doorzoeken"
        />
        <button
          className={statusFilter === "problems" ? "compact-button" : "ghost compact-button"}
          aria-pressed={statusFilter === "problems"}
          title="Uitgevallen, verminderd en herstellend"
          onClick={() => setStatusFilter(statusFilter === "problems" ? "all" : "problems")}
        >
          Alleen problemen
        </button>
        <details
          className="filter-popover"
          open={filtersOpen}
          onToggle={(event) => setFiltersOpen((event.target as HTMLDetailsElement).open)}
        >
          <summary>Filters{activeFilterCount ? ` (${activeFilterCount})` : ""}</summary>
          <div>
            <label>Status<select aria-label="Topologie filteren op status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as FilterStatus)}><option value="all">Alle statussen</option><option value="problems">Problemen (uitgevallen, verminderd, herstellend)</option><option value="unresolved">Onopgeloste gezondheid</option>{(["healthy", "degraded", "down", "recovering", "unmonitored", "unknown", "maintenance"] as HealthStatus[]).map((item) => <option key={item} value={item}>{statusText(item)}</option>)}</select></label>
            <label>Bewaking<select aria-label="Topologie filteren op bewakingsbron" value={monitoringFilter} onChange={(event) => setMonitoringFilter(event.target.value as MonitoringFilter)}><option value="all">Elke bron</option>{(["active_probe", "docker_health", "appops_observation", "observed", "unmonitored"] as MonitoringState[]).map((item) => <option key={item} value={item}>{MONITORING_LABELS[item] ?? item.replaceAll("_", " ")}</option>)}</select></label>
            <label>Domein<select aria-label="Topologie filteren op domein" value={domainFilter} onChange={(event) => setDomainFilter(event.target.value)}><option value="all">Alle domeinen</option>{domains.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label>Applicatie<select aria-label="Topologie filteren op applicatie" value={applicationFilter} onChange={(event) => setApplicationFilter(event.target.value)}><option value="all">Alle applicaties</option>{applications.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label>Omgeving<select aria-label="Topologie filteren op omgeving" value={environmentFilter} onChange={(event) => setEnvironmentFilter(event.target.value)}><option value="all">Alle omgevingen</option>{environments.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label>Kritiek<select aria-label="Topologie filteren op kritiek" value={criticalityFilter} onChange={(event) => setCriticalityFilter(event.target.value)}><option value="all">Alle kritiekniveaus</option>{(["low", "medium", "high", "critical"] as Criticality[]).map((item) => <option key={item} value={item}>{criticalityText(item)}</option>)}</select></label>
            <label>Levenscyclus<select aria-label="Topologie filteren op levenscyclus" value={lifecycleFilter} onChange={(event) => setLifecycleFilter(event.target.value)}><option value="all">Alle levenscycli</option>{["active", "missing", "stale", "retired", "ignored"].map((item) => <option key={item} value={item}>{lifecycleText(item)}</option>)}</select></label>
          </div>
        </details>
        {onFit && <button className="ghost compact-button" onClick={onFit}>Passend</button>}
        {onArrange && <button className="ghost compact-button" onClick={onArrange}>Schikken</button>}
        <button className="ghost compact-button" disabled={!onToggleInspector} onClick={onToggleInspector}>{inspectorOpen ? "Details verbergen" : "Details"}</button>
      </div>
      {activeFilters
        .filter((item) => item.value !== "all")
        .map(({ label, value, clear }) => (
          <button key={label} className="filter-chip" onClick={clear}>
            {label}: {value} ×
          </button>
        ))}
    </section>
  );
}
