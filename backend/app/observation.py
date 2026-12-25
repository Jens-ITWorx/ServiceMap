"""Recurring, side-effect-bounded infrastructure health observation."""

from __future__ import annotations

import logging
import os
import threading
import time
from dataclasses import dataclass
from datetime import timedelta
from uuid import uuid4

from .container_follow import container_names, find_moves
from .docker_discovery import DockerHealthObservation, appops_inventory, observe_container_health
from .docker_provider import docker_provider_mode
from .evidence import appops_health_status, utc_now
from .incidents import sync_incidents
from .models import (
    EvidenceProvider,
    EvidenceScope,
    HealthEvidence,
    HealthStatus,
    ProviderHealth,
    ProviderStatus,
    Service,
)
from .store import Store

logger = logging.getLogger("servicemap.observation")

# The read broker refuses a listing when a container changes while it is being
# read. On a busy host that happens regularly and is over within a second.
DOCKER_RETRY_DELAYS_SECONDS = (1.0, 3.0, 6.0)
# Rewrite unchanged evidence once less than this share of its TTL is left.
OBSERVATION_RENEW_BELOW = 0.75


def observe_docker(docker_host: str) -> list[DockerHealthObservation]:
    """Read Docker health, retrying short refusals within the same cycle.

    Without this one refusal cost a full interval, and a few in a row let the
    evidence of every Docker service expire at once.
    """

    for delay in DOCKER_RETRY_DELAYS_SECONDS:
        try:
            return observe_container_health(docker_host)
        except (OSError, RuntimeError) as exc:
            logger.info("Docker-waarneming mislukt, nieuwe poging over %s s: %s", delay, exc)
            time.sleep(delay)
    return observe_container_health(docker_host)


def observation_ttl(interval_seconds: int) -> timedelta:
    """Provider observation TTL with room for a cycle that fails completely.

    A failed cycle with all its retries can take most of a minute. Together
    with OBSERVATION_RENEW_BELOW at least 3.75 intervals are left after every
    successful cycle, so one or two failures never turn the topology unknown.
    """

    return timedelta(seconds=max(150, interval_seconds * 5))


def _appops_status(value: str | None) -> HealthStatus | None:
    return appops_health_status(value)


def _docker_status(state: str, health: str | None) -> HealthStatus | None:
    if (health or "").casefold() in {"unhealthy", "down"} or state.casefold() in {"exited", "dead", "stopped"}:
        return HealthStatus.DOWN
    if (health or "").casefold() == "degraded" or state.casefold() == "restarting":
        return HealthStatus.DEGRADED
    if (health or "").casefold() == "healthy":
        return HealthStatus.HEALTHY
    return None


@dataclass(frozen=True)
class ObservationResult:
    docker_observations: int = 0
    appops_observations: int = 0
    skipped: bool = False


class ObservationManager:
    """Refresh provider evidence only; discovery and reconciliation stay manual."""

    def __init__(self, store: Store, *, interval_seconds: int) -> None:
        self.store = store
        self.interval_seconds = interval_seconds
        self._lock = threading.Lock()
        # Moves seen in the previous cycle, by service id.
        self._pending_moves: dict[str, str] = {}

    @staticmethod
    def _docker_host() -> str:
        return os.getenv("SERVICEMAP_DOCKER_HOST", "unix:///var/run/docker.sock")

    @staticmethod
    def _appops_url() -> str | None:
        return os.getenv("SERVICEMAP_APPOPS_URL")

    def _follow_containers(
        self, services: list[Service], observations: list[DockerHealthObservation]
    ) -> list[Service]:
        """Rebind services whose container came back under another name.

        A move has to be seen in two cycles in a row: while a release is busy
        containers briefly exist under temporary names.
        """

        known = self.store.container_names()
        moves = find_moves(services, observations, known)
        confirmed = [move for move in moves if self._pending_moves.get(move.service_id) == move.new_ref]
        self._pending_moves = {move.service_id: move.new_ref for move in moves}
        moved = False
        for move in confirmed:
            if self.store.move_service_to_container(
                move.service_id,
                old_ref=move.old_ref,
                new_ref=move.new_ref,
                compose_project=move.compose_project,
                container_name=move.container_name,
            ):
                moved = True
                logger.info("%s volgt nu %s (was %s)", move.service_name, move.new_ref, move.old_ref)
        if moved:
            services = self.store.list_services()
        names = container_names(services, observations)
        self.store.remember_container_names(
            {service_id: name for service_id, name in names.items() if known.get(service_id) != name}
        )
        return services

    def refresh(self) -> ObservationResult:
        if self.store.demo_active() or not self._lock.acquire(blocking=False):
            return ObservationResult(skipped=True)
        try:
            now = utc_now()
            valid_until = now + observation_ttl(self.interval_seconds)
            services = self.store.list_services()
            persisted_app_links = self.store.application_evidence_links(EvidenceProvider.APPOPS)
            appops = appops_inventory(self._appops_url())
            if appops.available:
                self.store.set_provider_status(
                    ProviderStatus(
                        provider=EvidenceProvider.APPOPS,
                        status=ProviderHealth.HEALTHY,
                        observed_at=now,
                        valid_until=valid_until,
                        detail=appops.detail,
                        metadata={"mapping_count": len(appops.by_container)},
                    )
                )
            else:
                self.store.set_provider_status(
                    ProviderStatus(
                        provider=EvidenceProvider.APPOPS,
                        status=ProviderHealth.UNAVAILABLE,
                        observed_at=now,
                        valid_until=valid_until,
                        detail=appops.detail,
                    )
                )

            linked_apps: dict[str, set[str]] = {
                app_id: set(service_ids) for app_id, service_ids in persisted_app_links.items()
            }
            docker_count = 0
            try:
                docker_observations = observe_docker(self._docker_host())
                if (
                    docker_provider_mode() == "broker"
                    and not docker_observations
                    and any((service.source_ref or "").startswith("docker:") for service in services)
                ):
                    raise ValueError("De Docker-broker gaf geen containers terug voor de ingestelde services")
                services = self._follow_containers(services, docker_observations)
                services_by_ref = {service.source_ref: service for service in services if service.source_ref}
                observed_refs = {item.stable_source_ref for item in docker_observations}
                missing = sum(
                    ref.startswith("docker:") and ref not in observed_refs and service.lifecycle.value == "active"
                    for ref, service in services_by_ref.items()
                )
                self.store.set_provider_status(
                    ProviderStatus(
                        provider=EvidenceProvider.DOCKER,
                        status=ProviderHealth.HEALTHY,
                        observed_at=now,
                        valid_until=valid_until,
                        detail=f"{len(docker_observations)} containers waargenomen"
                        + (f"; {missing} bekende services zonder container" if missing else ""),
                        metadata={"container_count": len(docker_observations), "missing_services": missing},
                    )
                )
                for observation in docker_observations:
                    service = services_by_ref.get(observation.stable_source_ref)
                    if service is None:
                        continue
                    docker_count += 1
                    appops_info = appops.by_container.get(observation.name.casefold())
                    if appops_info:
                        linked_apps.setdefault(appops_info.app_id, set()).add(service.id)
                    status = _docker_status(observation.state, observation.health)
                    if status is None:
                        continue
                    self.store.record_health_evidence(
                        HealthEvidence(
                            id=str(uuid4()),
                            subject_type="service",
                            subject_id=service.id,
                            service_id=service.id,
                            provider=EvidenceProvider.DOCKER,
                            provider_ref=observation.stable_source_ref,
                            status=status,
                            scope=EvidenceScope.COMPONENT,
                            confidence=0.95 if observation.healthcheck_present else 0.8,
                            observed_at=now,
                            valid_until=valid_until,
                            received_at=now,
                            summary="Docker-healthcheck" if observation.healthcheck_present else "Docker-runtimestatus",
                            metadata={
                                "container_id": observation.container_id,
                                "state": observation.state,
                                "health": observation.health,
                            },
                        ),
                        renew_below=OBSERVATION_RENEW_BELOW,
                    )
            except (OSError, RuntimeError, ValueError) as exc:
                logger.warning("Docker-waarneming mislukt: %s", exc)
                self.store.set_provider_status(
                    ProviderStatus(
                        provider=EvidenceProvider.DOCKER,
                        status=ProviderHealth.UNAVAILABLE,
                        observed_at=now,
                        valid_until=valid_until,
                        detail=str(exc)[:500],
                    )
                )

            appops_count = 0
            if appops.available:
                for app_id, service_ids in linked_apps.items():
                    info = next(
                        (item for item in appops.by_container.values() if item.app_id == app_id),
                        None,
                    )
                    status = _appops_status(info.health if info else None)
                    if info is None or status is None or not service_ids:
                        continue
                    appops_count += 1
                    self.store.record_health_evidence(
                        HealthEvidence(
                            id=str(uuid4()),
                            subject_type="application",
                            subject_id=f"appops:{app_id}",
                            provider=EvidenceProvider.APPOPS,
                            provider_ref=app_id,
                            status=status,
                            scope=EvidenceScope.APPLICATION,
                            confidence=info.discovery_confidence if info.discovery_confidence is not None else 0.5,
                            observed_at=now,
                            valid_until=valid_until,
                            received_at=now,
                            summary="Applicatiegezondheid via AppOps; nooit gebruikt als directe componentgezondheid",
                            metadata={
                                "app_id": app_id,
                                "category": info.category,
                                "policy_profile": info.policy_profile,
                                "app_type": info.app_type,
                                "discovery_confidence": info.discovery_confidence,
                            },
                        ),
                        service_ids=sorted(service_ids),
                        renew_below=OBSERVATION_RENEW_BELOW,
                    )
            # Without this, an outage that only Docker sees stayed out of the
            # incident journal until a probe finished or someone opened the UI.
            sync_incidents(self.store)
            return ObservationResult(docker_observations=docker_count, appops_observations=appops_count)
        finally:
            self._lock.release()
