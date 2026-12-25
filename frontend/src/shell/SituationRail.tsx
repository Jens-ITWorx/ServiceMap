import { Crosshair } from "lucide-react";

import type { HealthStatus, MonitoringState, ProviderStatus } from "../api";
import { StatusIcon } from "../components/StatusIcon";
import { MONITORING_LABELS, providerHealthText, providerText, statusText } from "../labels";
import { MONITORING_ORDER, STATUS_ORDER, openIncidentText, type SystemSummary } from "../systemSummary";

type SituationRailProps = {
  summary: SystemSummary;
  providers: ProviderStatus[];
  /** The status the map is filtered on, if it is a single status. */
  activeStatus: string;
  onStatus: (status: HealthStatus) => void;
  onRootCause: (serviceId: string) => void;
  onUnresolved: () => void;
};

/**
 * The left column of the map. The header already states the verdict, so this
 * column holds only what you can act on: each row is a lens on the map, and
 * explanations live in the inspector or in a row's tooltip.
 */
export function SituationRail({
  summary,
  providers,
  activeStatus,
  onStatus,
  onRootCause,
  onUnresolved,
}: SituationRailProps) {
  const statuses = STATUS_ORDER.filter((status) => summary.byStatus[status] > 0);
  const sources = MONITORING_ORDER.filter((state: MonitoringState) => summary.coverage[state] > 0);
  const sourceTitle = sources.map((state) => `${MONITORING_LABELS[state] ?? state}: ${summary.coverage[state]}`).join("\n");
  // Healthy sources are the expected case; only a source that needs attention earns a row.
  const attentionProviders = providers.filter((provider) => provider.status !== "healthy");
  return (
    <section className="situation-rail" aria-label="Situatie">
      <div className="rail-block">
        <h2 className="section-title">Situatie</h2>
        <ul className="situation-list">
          {statuses.map((status) => (
            <li key={status}>
              <button
                className={`situation-row status-${status}`}
                aria-pressed={activeStatus === status}
                onClick={() => onStatus(status)}
              >
                <StatusIcon status={status} />
                <span>{statusText(status)}</span>
                {/* Keyed by value: a changed count re-enters with a small tick. */}
                <strong key={summary.byStatus[status]} className="count-tick">{summary.byStatus[status]}</strong>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="rail-block">
        <h2 className="section-title">Hoofdoorzaak</h2>
        {summary.rootCauses.length ? (
          <ul className="situation-list">
            {summary.rootCauses.map((root) => (
              <li key={root.serviceId}>
                <button className="root-row" title={root.reason} onClick={() => onRootCause(root.serviceId)}>
                  <Crosshair size={15} aria-hidden="true" />
                  <span className="root-row-name">{root.name}</span>
                  <span className="root-row-meta">{root.affected} geraakt</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rail-empty">{openIncidentText(summary)}.</p>
        )}
      </div>
      <div className="rail-block">
        <h2 className="section-title">Dekking</h2>
        <p className="rail-figure" title={sourceTitle || undefined}>
          <strong>{summary.resolved}</strong>
          <span>/ {summary.total} met actueel bewijs</span>
        </p>
        {summary.total > 0 && (
          <progress className="hairline-meter" value={summary.resolved} max={summary.total} aria-label="Services met actueel bewijs" />
        )}
        {sources.length > 1 && (
          <ul className="source-list">
            {sources.map((state) => (
              <li key={state}>
                <span>{MONITORING_LABELS[state] ?? state}</span>
                <strong>{summary.coverage[state]}</strong>
              </li>
            ))}
          </ul>
        )}
        {summary.unresolved > 0 && (
          <button className="text-button rail-link" onClick={onUnresolved}>
            {summary.unresolved} zonder bewijs tonen
          </button>
        )}
      </div>
      {attentionProviders.length > 0 && (
        <div className="rail-block">
          <h2 className="section-title">Bronnen</h2>
          <ul className="source-list">
            {attentionProviders.map((provider) => (
              <li key={provider.provider} className={`provider-${provider.status}`}>
                <span>{providerText(provider.provider)}</span>
                <strong>{providerHealthText(provider.status)}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
