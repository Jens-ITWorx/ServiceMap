/**
 * Event-driven refresh planning.
 *
 * Every SSE event used to trigger a full reload (services, incidents,
 * overview, events, demo, six discovery reads, the semantic topology and the
 * selected service's history): about sixteen requests per probe.  The server
 * event already says what changed, so each event type maps to the smallest
 * set of data slices that can be affected, and a single-flight scheduler
 * coalesces bursts into one run per slice set.
 */

export type RefreshScope = "core" | "discovery" | "providers" | "history";

export type RealtimeEvent = {
  event_type?: unknown;
  service_id?: unknown;
};

/** Every event type the backend publishes on the SSE stream. */
export const SSE_EVENT_TYPES = [
  "probe.completed",
  "service.state_changed",
  "service.maintenance_changed",
  "flapping.detected",
  "health.evidence_changed",
  "provider.status_changed",
  "incident.opened",
  "incident.updated",
  "incident.acknowledged",
  "incident.resolved",
  "incident.duplicate_resolved",
  "topology.changed",
] as const;

const CORE: RefreshScope[] = ["core"];

/**
 * Data slices an event can affect.  ``core`` is the topology/health/incident
 * read set; ``history`` only matters for the selected service and is
 * resolved by the caller against ``service_id``.
 */
export function scopesForEvent(event: RealtimeEvent): RefreshScope[] {
  const type = typeof event.event_type === "string" ? event.event_type : "";
  switch (type) {
    case "probe.completed":
    case "service.state_changed":
    case "flapping.detected":
      return ["core", "history"];
    case "service.maintenance_changed":
    case "health.evidence_changed":
      return CORE;
    case "provider.status_changed":
      return ["providers", "core"];
    case "topology.changed":
      return ["core", "discovery"];
    default:
      if (type.startsWith("incident.")) return CORE;
      // Unknown or future event types: stay correct with a core refresh.
      return CORE;
  }
}

type Timers = {
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

export type RefreshRequest = {
  scopes: Set<RefreshScope>;
  serviceIds: Set<string>;
};

export type RefreshScheduler = {
  /** Queue a refresh; bursts within ``delayMs`` collapse into one run. */
  request: (scopes: Iterable<RefreshScope>, serviceId?: string | null) => void;
  /** Queue the refresh an SSE event implies. */
  requestForEvent: (event: RealtimeEvent) => void;
  dispose: () => void;
};

/**
 * Single-flight, trailing-debounced scheduler with a maximum wait.
 *
 * - Requests arriving within ``delayMs`` merge into one run.
 * - A continuous stream still runs at least every ``maxWaitMs``.
 * - Only one run is in flight; requests made meanwhile are merged and run
 *   once afterwards, so slow responses can never overlap or arrive out of
 *   order and overwrite newer state.
 */
export function createRefreshScheduler(
  run: (request: RefreshRequest) => Promise<void>,
  {
    delayMs = 250,
    maxWaitMs = 2_000,
    timers = globalThis as unknown as Timers,
  }: { delayMs?: number; maxWaitMs?: number; timers?: Timers } = {},
): RefreshScheduler {
  let pendingScopes = new Set<RefreshScope>();
  let pendingServices = new Set<string>();
  let timer: unknown;
  let firstQueuedAt: number | null = null;
  let inFlight = false;
  let disposed = false;

  const hasPending = () => pendingScopes.size > 0;

  const flush = async () => {
    timer = undefined;
    firstQueuedAt = null;
    if (disposed || inFlight || !hasPending()) return;
    const request: RefreshRequest = { scopes: pendingScopes, serviceIds: pendingServices };
    pendingScopes = new Set();
    pendingServices = new Set();
    inFlight = true;
    try {
      await run(request);
    } catch {
      // ``run`` reports its own errors; the scheduler must keep working.
    } finally {
      inFlight = false;
      if (!disposed && hasPending()) arm();
    }
  };

  const arm = () => {
    const now = Date.now();
    if (firstQueuedAt === null) firstQueuedAt = now;
    if (timer !== undefined) timers.clearTimeout(timer);
    const remainingMaxWait = Math.max(0, firstQueuedAt + maxWaitMs - now);
    timer = timers.setTimeout(() => void flush(), Math.min(delayMs, remainingMaxWait));
  };

  const request = (scopes: Iterable<RefreshScope>, serviceId?: string | null) => {
    if (disposed) return;
    for (const scope of scopes) pendingScopes.add(scope);
    if (serviceId) pendingServices.add(serviceId);
    // While a run is in flight the merged request is armed when it ends.
    if (!inFlight) arm();
  };

  return {
    request,
    requestForEvent(event) {
      const serviceId = typeof event.service_id === "string" ? event.service_id : null;
      request(scopesForEvent(event), serviceId);
    },
    dispose() {
      disposed = true;
      if (timer !== undefined) timers.clearTimeout(timer);
      timer = undefined;
    },
  };
}

/** Exponential reconnect delay with ±20% jitter so tabs do not reconnect in lockstep. */
export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(1_000 * 2 ** Math.max(0, attempt), 30_000);
  return Math.round(base * (0.8 + random() * 0.4));
}
