import { Fragment } from "react";

import type { HealthStatus, MonitoringState, ServiceSnapshot } from "./api";
import { formatDateTime, statusText } from "./labels";

/** Shared presentation helpers for the shell and its panels. */

export const effectiveStatus = (snapshot: ServiceSnapshot): HealthStatus =>
  snapshot.effective_status ?? snapshot.latest_probe?.status ?? "unknown";

export const statusLabel = (status: HealthStatus) =>
  status === "unknown" ? "Gezondheid onbekend" : statusText(status);

/** Spoken summary of the history strip; the dots alone are colour-only. */
export function historySummary(history: { status: string }[]): string {
  if (!history.length) return "Geen controlegeschiedenis";
  const word = (status: string) => statusText(status as HealthStatus).toLowerCase();
  const tally = new Map<string, number>();
  for (const item of history) tally.set(item.status, (tally.get(item.status) ?? 0) + 1);
  const parts = [...tally].map(([status, count]) => `${count} ${word(status)}`).join(", ");
  return `Laatste ${history.length} controles: ${parts}. Meest recent: ${word(history[0].status)}.`;
}

export const formatDate = (value: string | null | undefined) =>
  value ? formatDateTime(value) : "—";

/** Lets hostnames and URLs wrap after dots, colons and slashes, never mid-word. */
export const breakable = (value: string) =>
  value.split(/(?<=[.:/])/).map((part, index) => (
    <Fragment key={index}>
      {index > 0 && <wbr />}
      {part}
    </Fragment>
  ));

export const monitoringLabel = (state: MonitoringState) =>
  ({
    active_probe: "Actieve controle",
    docker_health: "Docker-gezondheid",
    appops_observation: "Waargenomen via AppOps",
    observed: "Runtime waargenomen",
    unmonitored: "Niet bewaakt",
    disabled: "Bewaking uitgeschakeld",
  })[state];

export const hasCurrentNetworkProbe = (snapshot: ServiceSnapshot) =>
  snapshot.service.monitoring_state === "active_probe";

export function downloadText(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

/** End of a maintenance window ``minutes`` from now; 0 means open-ended. */
export function maintenanceEnd(minutes: number): string | null {
  return minutes > 0 ? new Date(Date.now() + minutes * 60_000).toISOString() : null;
}
