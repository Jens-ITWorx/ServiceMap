import { dayKey, formatDay, formatTime } from "./labels";

export type ActivityEvent = {
  id: string;
  created_at: string;
  event_type: string;
  message: string;
  service_id?: string | null;
};

export type ActivityTone = "ok" | "warn" | "bad" | "maint" | "accent" | "neutral";

export type ActivityRow = {
  id: string;
  type: string;
  message: string;
  createdAt: string;
  serviceIds: string[];
  count: number;
};

export type ActivityDay = { key: string; label: string; rows: ActivityRow[] };

const EVENT_LABELS: Record<string, { label: string; tone: ActivityTone }> = {
  "incident.opened": { label: "Incident geopend", tone: "bad" },
  "incident.resolved": { label: "Incident opgelost", tone: "ok" },
  "incident.duplicate_resolved": { label: "Dubbel incident gesloten", tone: "neutral" },
  "incident.acknowledged": { label: "Incident bevestigd", tone: "warn" },
  "incident.updated": { label: "Impact herberekend", tone: "neutral" },
  "incident.note": { label: "Incidentnotitie", tone: "neutral" },
  "service.state_changed": { label: "Gezondheid gewijzigd", tone: "neutral" },
  "service.runtime_observed": { label: "Runtime waargenomen", tone: "neutral" },
  "service.maintenance_changed": { label: "Onderhoud", tone: "maint" },
  "topology.changed": { label: "Topologie gewijzigd", tone: "accent" },
  "flapping.detected": { label: "Wisselvalligheid vastgesteld", tone: "warn" },
};

/** A readable label and tone for an event type; unknown types are humanised. */
export function eventMeta(type: string): { label: string; tone: ActivityTone } {
  const known = EVENT_LABELS[type];
  if (known) return known;
  const words = type.replace(/[._]+/g, " ").trim();
  return { label: words ? words[0].toUpperCase() + words.slice(1) : "Gebeurtenis", tone: "neutral" };
}

export function dayLabel(date: Date, now: Date = new Date()): string {
  const today = dayKey(now);
  const eventDay = dayKey(date);
  if (eventDay === today) return "Vandaag";
  // Compare Brussels calendar dates at UTC midnight so DST and the viewer's
  // local time zone cannot change the distance between adjacent dates.
  if (Date.parse(today + "T00:00:00Z") - Date.parse(eventDay + "T00:00:00Z") === 86_400_000) return "Gisteren";
  return formatDay(date);
}

export function timeOf(value: string): string {
  return formatTime(value);
}

/**
 * Groups the journal per calendar day and collapses bursts: consecutive
 * events with the same type and message within the same minute become one
 * row that lists every affected service.
 */
export function groupActivity(events: ActivityEvent[], now: Date = new Date()): ActivityDay[] {
  const days: ActivityDay[] = [];
  for (const event of events) {
    const date = new Date(event.created_at);
    const key = dayKey(date);
    let day = days[days.length - 1];
    if (!day || day.key !== key) {
      day = { key, label: dayLabel(date, now), rows: [] };
      days.push(day);
    }
    const last = day.rows[day.rows.length - 1];
    const sameBurst =
      last &&
      last.type === event.event_type &&
      last.message === event.message &&
      Math.abs(new Date(last.createdAt).getTime() - date.getTime()) < 60_000;
    if (sameBurst) {
      last.count += 1;
      if (event.service_id && !last.serviceIds.includes(event.service_id)) last.serviceIds.push(event.service_id);
    } else {
      day.rows.push({
        id: event.id,
        type: event.event_type,
        message: event.message,
        createdAt: event.created_at,
        serviceIds: event.service_id ? [event.service_id] : [],
        count: 1,
      });
    }
  }
  return days;
}
