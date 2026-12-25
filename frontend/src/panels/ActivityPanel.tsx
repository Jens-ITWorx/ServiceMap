import {
  Activity,
  Circle,
  CircleCheck,
  Eye,
  MessageSquare,
  Network,
  RefreshCw,
  Server,
  Siren,
  Wrench,
  type LucideIcon,
} from "lucide-react";

import type { ServiceSnapshot } from "../api";
import { PageHead } from "../shell/PageHead";
import { eventMeta, groupActivity, timeOf, type ActivityEvent } from "../activityView";

const ACTIVITY_ICONS: Record<string, LucideIcon> = {
  "incident.opened": Siren,
  "incident.resolved": CircleCheck,
  "incident.duplicate_resolved": CircleCheck,
  "incident.acknowledged": Eye,
  "incident.updated": RefreshCw,
  "incident.note": MessageSquare,
  "service.state_changed": Activity,
  "service.runtime_observed": Server,
  "service.maintenance_changed": Wrench,
  "topology.changed": Network,
  "flapping.detected": Activity,
};

type Props = {
  events: ActivityEvent[];
  family: string;
  onFamilyChange: (family: string) => void;
  busy: boolean;
  exhausted: boolean;
  onLoadMore: () => void;
  serviceById: Map<string, ServiceSnapshot>;
  onOpenService: (serviceId: string) => void;
};

/** The event log, grouped by day, with repeated events folded together. */
export function ActivityPanel({ events, family, onFamilyChange, busy, exhausted, onLoadMore, serviceById, onOpenService }: Props) {
  return (
    <>
      <PageHead title="Activiteit" summary="Alles wat ServiceMap vaststelde, per dag en met herhalingen samengevoegd.">
        <label>
          Type
          <select value={family} onChange={(event) => onFamilyChange(event.target.value)}>
            <option value="">Alle gebeurtenissen</option>
            <option value="incident.">Incidenten</option>
            <option value="service.">Servicestatus en onderhoud</option>
            <option value="topology.">Topologiewijzigingen</option>
            <option value="flapping.">Wisselvallig</option>
          </select>
        </label>
      </PageHead>
    <section className="panel-section activity-panel">
      <div className="activity-days">
        {groupActivity(events).map((day) => (
          <section key={day.key} className="activity-day" aria-label={day.label}>
            <h3>{day.label}</h3>
            <ol className="activity-list">
              {day.rows.map((row) => {
                const meta = eventMeta(row.type);
                const Icon = ACTIVITY_ICONS[row.type] ?? Circle;
                const rowServices = row.serviceIds
                  .map((id) => serviceById.get(id)?.service)
                  .filter((item): item is NonNullable<typeof item> => Boolean(item));
                return (
                  <li key={row.id} className={`activity-row tone-${meta.tone}`}>
                    <time dateTime={row.createdAt}>{timeOf(row.createdAt)}</time>
                    <span className="activity-icon">
                      <Icon size={15} aria-hidden="true" />
                    </span>
                    <span className="activity-text">
                      <strong>{meta.label}</strong>
                      {row.count > 1 && <span className="activity-count">×{row.count}</span>}
                      <span className="activity-message">
                        {row.message.toLowerCase().startsWith(`${meta.label.toLowerCase()}: `)
                          ? row.message.slice(meta.label.length + 2)
                          : row.message}
                      </span>
                    </span>
                    {rowServices.length > 0 && (
                      <span className="activity-services">
                        {rowServices.slice(0, 6).map((service) => (
                          <button key={service.id} className="ghost compact-button" onClick={() => onOpenService(service.id)}>
                            {service.name}
                          </button>
                        ))}
                        {rowServices.length > 6 && (
                          <span className="activity-more">+{rowServices.length - 6} meer</span>
                        )}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>
        ))}
      </div>
      {!events.length && (
        <p className="muted" role="status">
          {busy ? "Gebeurtenissen laden…" : family ? "Geen gebeurtenissen van dit type." : "Geen gebeurtenissen geregistreerd."}
        </p>
      )}
      {!exhausted && events.length > 0 && (
        <button className="ghost" disabled={busy} onClick={onLoadMore}>
          {busy ? "Laden…" : "Oudere gebeurtenissen laden"}
        </button>
      )}
    </section>
    </>
  );
}
