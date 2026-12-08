import { describe, expect, it } from "vitest";

import { dayLabel, eventMeta, groupActivity, type ActivityEvent } from "./activityView";

const event = (id: string, at: string, type: string, message: string, service?: string): ActivityEvent => ({
  id,
  created_at: at,
  event_type: type,
  message,
  service_id: service ?? null,
});

describe("activity journal view", () => {
  it("collapses a burst of identical events into one row with every service", () => {
    const days = groupActivity(
      [
        event("1", "2026-11-19T21:19:00.100Z", "incident.resolved", "Root cause recovered", "a"),
        event("2", "2026-11-19T21:19:00.200Z", "incident.resolved", "Root cause recovered", "b"),
        event("3", "2026-11-19T21:19:00.300Z", "incident.resolved", "Root cause recovered", "a"),
        event("4", "2026-11-19T21:18:10.000Z", "incident.opened", "Incident opened", "c"),
      ],
      new Date("2026-11-19T22:00:00Z"),
    );
    expect(days).toHaveLength(1);
    expect(days[0].rows).toHaveLength(2);
    expect(days[0].rows[0]).toMatchObject({ count: 3, serviceIds: ["a", "b"] });
    expect(days[0].rows[1]).toMatchObject({ type: "incident.opened", count: 1 });
  });

  it("starts a new day group and does not merge across days or minutes", () => {
    const days = groupActivity([
      event("1", "2026-11-19T10:00:00Z", "topology.changed", "Changed"),
      event("2", "2026-11-19T09:58:00Z", "topology.changed", "Changed"),
      event("3", "2026-11-17T10:00:00Z", "topology.changed", "Changed"),
    ]);
    expect(days.map((day) => day.rows.length)).toEqual([2, 1]);
  });

  it("labels days relative to now and humanises unknown event types", () => {
    const now = new Date("2026-11-19T12:00:00+01:00");
    expect(dayLabel(new Date("2026-11-19T08:00:00+01:00"), now)).toBe("Vandaag");
    expect(dayLabel(new Date("2026-11-18T23:00:00+01:00"), now)).toBe("Gisteren");
    expect(eventMeta("incident.opened")).toEqual({ label: "Incident geopend", tone: "bad" });
    expect(eventMeta("backup.created_ok").label).toBe("Backup created ok");
  });

  it("keeps yesterday in Brussels across both daylight-saving transitions", () => {
    expect(dayLabel(new Date("2026-03-29T12:00:00+02:00"), new Date("2026-03-30T00:15:00+02:00"))).toBe("Gisteren");
    expect(dayLabel(new Date("2026-10-24T12:00:00+02:00"), new Date("2026-10-25T23:45:00+01:00"))).toBe("Gisteren");
  });
});
