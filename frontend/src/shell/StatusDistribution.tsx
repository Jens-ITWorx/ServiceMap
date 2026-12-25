import type { HealthStatus } from "../api";
import { formatNumber, statusText } from "../labels";
import { STATUS_ORDER, type SystemSummary } from "../systemSummary";

/**
 * One hairline bar whose segments are the effective-status counts. The
 * segments always add up to the service total, so the bar can never show a
 * share the numbers elsewhere do not.
 */
export function StatusDistribution({ summary, className = "" }: { summary: SystemSummary; className?: string }) {
  const parts = STATUS_ORDER.filter((status) => summary.byStatus[status] > 0);
  const label = summary.total
    ? `Statusverdeling van ${summary.total} services: ${parts
        .map((status) => `${formatNumber(summary.byStatus[status])} ${statusText(status).toLowerCase()}`)
        .join(", ")}`
    : "Nog geen services";
  return (
    <span className={`status-distribution ${className}`} role="img" aria-label={label}>
      {summary.total ? (
        parts.map((status: HealthStatus) => (
          <i
            key={status}
            className={`dist-${status}`}
            style={{ flexGrow: summary.byStatus[status] }}
          />
        ))
      ) : (
        <i className="dist-empty" style={{ flexGrow: 1 }} />
      )}
    </span>
  );
}
