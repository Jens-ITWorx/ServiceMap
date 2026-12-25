from __future__ import annotations

import asyncio
import logging
from time import monotonic

from .loops import LoopStatus, loop_registry, record_failure, record_success
from .models import ProbeResult
from .probes import probe_many
from .store import Store

logger = logging.getLogger("servicemap.scheduler")

_PRUNE_INTERVAL_SECONDS = 3600


def _save_results(store: Store, results: list[ProbeResult]) -> None:
    """Store one round and reconcile incidents once, not once per result."""

    from .incidents import sync_incidents

    for result in results:
        try:
            store.save_probe(result, sync=False)
        except Exception:
            logger.exception("Saving the probe result of service %s failed", result.service_id)
    sync_incidents(store)


async def scheduled_probe_loop(
    store: Store,
    *,
    interval_seconds: int,
    timeout_seconds: float,
    retries: int,
    concurrency: int,
    retention_days: int,
    event_retention_days: int | None = None,
) -> None:
    status = loop_registry.register("probes", interval_seconds)
    try:
        await _probe_loop(
            store,
            status,
            interval_seconds=interval_seconds,
            timeout_seconds=timeout_seconds,
            retries=retries,
            concurrency=concurrency,
            retention_days=retention_days,
            event_retention_days=event_retention_days,
        )
    finally:
        loop_registry.unregister("probes")


async def _probe_loop(
    store: Store,
    status: LoopStatus,
    *,
    interval_seconds: int,
    timeout_seconds: float,
    retries: int,
    concurrency: int,
    retention_days: int,
    event_retention_days: int | None,
) -> None:
    next_due: dict[str, float] = {}
    next_prune = 0.0
    while True:
        wake_at = monotonic() + interval_seconds
        try:
            # The Explore demo is deliberately synthetic. Pausing scheduled
            # probes while it is active keeps its seeded incident and history
            # deterministic and avoids any dependency on external services.
            status.paused = getattr(store, "demo_active", lambda: False)()
            if not status.paused:
                services = store.list_services()
                now = monotonic()
                due = [
                    service
                    for service in services
                    if service.enabled
                    and service.monitoring_enabled
                    and now >= next_due.get(service.id, 0)
                ]
                if due:
                    results = await probe_many(
                        due,
                        timeout_seconds=None,
                        retries=None,
                        concurrency=concurrency,
                        trigger="scheduled",
                        default_timeout_seconds=timeout_seconds,
                        default_retries=retries,
                    )
                    for service in due:
                        next_due[service.id] = now + (service.interval_seconds or interval_seconds)
                    # Off the event loop: SQLite writes would stall API requests.
                    await asyncio.to_thread(_save_results, store, results)
                # Wake when the next service is due. Sleeping a fixed interval
                # probed a 5 s service every 8 s next to a 4 s default.
                wake_at = min(
                    [
                        wake_at,
                        *(
                            next_due.get(service.id, 0.0)
                            for service in services
                            if service.enabled and service.monitoring_enabled
                        ),
                    ]
                )
            if monotonic() >= next_prune:
                next_prune = monotonic() + _PRUNE_INTERVAL_SECONDS
                if event_retention_days is None:
                    store.prune_probes(retention_days)
                else:
                    # Events have their own (longer) retention; pruning them at the
                    # probe retention silently shortened the journal.
                    store.prune_probes(retention_days, event_retention_days)
            if not status.paused:
                record_success(status)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            record_failure(status, exc)
            logger.exception("Scheduled probe cycle failed")

        await asyncio.sleep(max(1.0, wake_at - monotonic()))
