import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createRefreshScheduler,
  reconnectDelay,
  scopesForEvent,
  SSE_EVENT_TYPES,
  type RefreshRequest,
} from "./refreshPlan";

describe("scopesForEvent", () => {
  it("never reloads discovery for probe or health events", () => {
    for (const type of [
      "probe.completed",
      "service.state_changed",
      "health.evidence_changed",
      "incident.opened",
      "service.maintenance_changed",
    ]) {
      expect(scopesForEvent({ event_type: type })).not.toContain("discovery");
      expect(scopesForEvent({ event_type: type })).toContain("core");
    }
  });

  it("reloads discovery only when the topology changes", () => {
    expect(scopesForEvent({ event_type: "topology.changed" })).toEqual(["core", "discovery"]);
    expect(scopesForEvent({ event_type: "provider.status_changed" })).toEqual(["providers", "core"]);
  });

  it("falls back to a core refresh for unknown events", () => {
    expect(scopesForEvent({ event_type: "something.new" })).toEqual(["core"]);
    expect(scopesForEvent({})).toEqual(["core"]);
  });

  it("listens to every type the backend publishes", () => {
    expect(SSE_EVENT_TYPES).toContain("health.evidence_changed");
    expect(SSE_EVENT_TYPES).toContain("provider.status_changed");
    expect(SSE_EVENT_TYPES).toContain("incident.duplicate_resolved");
  });
});

describe("createRefreshScheduler", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("collapses a burst of events into one merged run", async () => {
    const runs: RefreshRequest[] = [];
    const scheduler = createRefreshScheduler(async (request) => {
      runs.push(request);
    });
    for (let index = 0; index < 40; index += 1) {
      scheduler.requestForEvent({ event_type: "probe.completed", service_id: `svc-${index % 3}` });
    }
    scheduler.requestForEvent({ event_type: "topology.changed" });
    await vi.advanceTimersByTimeAsync(300);

    expect(runs).toHaveLength(1);
    expect([...runs[0].scopes].sort()).toEqual(["core", "discovery", "history"]);
    expect([...runs[0].serviceIds].sort()).toEqual(["svc-0", "svc-1", "svc-2"]);
  });

  it("never overlaps runs and replays requests made during a run once", async () => {
    let active = 0;
    let maxActive = 0;
    const runs: RefreshRequest[] = [];
    let release: () => void = () => undefined;
    const scheduler = createRefreshScheduler(async (request) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      runs.push(request);
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      active -= 1;
    });

    scheduler.request(["core"]);
    await vi.advanceTimersByTimeAsync(300);
    expect(runs).toHaveLength(1);

    // Requests while the first run is still in flight.
    scheduler.request(["core"]);
    scheduler.request(["discovery"]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(runs).toHaveLength(1);

    release();
    await vi.advanceTimersByTimeAsync(300);
    expect(runs).toHaveLength(2);
    expect([...runs[1].scopes].sort()).toEqual(["core", "discovery"]);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(maxActive).toBe(1);
  });

  it("still runs during a continuous stream thanks to maxWait", async () => {
    const run = vi.fn(async () => undefined);
    const scheduler = createRefreshScheduler(run, { delayMs: 250, maxWaitMs: 1_000 });
    for (let elapsed = 0; elapsed < 1_100; elapsed += 100) {
      scheduler.request(["core"]);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("keeps working after a failed run and stops after dispose", async () => {
    const run = vi
      .fn<(request: RefreshRequest) => Promise<void>>()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValue(undefined);
    const scheduler = createRefreshScheduler(run);
    scheduler.request(["core"]);
    await vi.advanceTimersByTimeAsync(300);
    scheduler.request(["core"]);
    await vi.advanceTimersByTimeAsync(300);
    expect(run).toHaveBeenCalledTimes(2);

    scheduler.dispose();
    scheduler.request(["core"]);
    await vi.advanceTimersByTimeAsync(300);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe("reconnectDelay", () => {
  it("backs off exponentially, caps at 30 s and jitters ±20%", () => {
    expect(reconnectDelay(0, () => 0.5)).toBe(1_000);
    expect(reconnectDelay(3, () => 0.5)).toBe(8_000);
    expect(reconnectDelay(20, () => 0.5)).toBe(30_000);
    expect(reconnectDelay(0, () => 0)).toBe(800);
    expect(reconnectDelay(0, () => 1)).toBe(1_200);
  });
});
