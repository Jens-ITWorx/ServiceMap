"""Keep a service on its container when a release gives that container a new name.

A service is bound to a container by its Compose project and service, or by its
container name. Some releases put a version or build hash in that name, or move
a container to another Compose project. The binding then pointed at nothing and
the service stayed unknown until somebody corrected it by hand.

The rules are deliberately narrow: exactly one free, running container has to
qualify. Anything ambiguous is left for a person to decide.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass

from .docker_discovery import DockerHealthObservation
from .models import DiscoveryLifecycle, Service

# "v1-5-0" is a version; a further number after it is a replica.
_VERSION = re.compile(r"(?<![a-z0-9])v\d+(?:-\d+){0,2}(?![a-z0-9])")
# A build hash or date stamp: at least seven hex characters with a digit in it.
_BUILD = re.compile(r"(?<![a-z0-9])(?=[a-f]*\d)[0-9a-f]{7,64}(?![a-z0-9])")
_STOPPED_STATES = {"created", "dead", "exited"}


@dataclass(frozen=True)
class ContainerMove:
    service_id: str
    service_name: str
    old_ref: str
    new_ref: str
    container_name: str
    compose_project: str | None


def _without_release(value: str) -> str:
    return re.sub(r"-+", "-", _BUILD.sub("", _VERSION.sub("", value))).strip("-")


def container_family(source_ref: str) -> str | None:
    """The reference without version and build markers, or None if nothing is left."""

    if not source_ref.startswith("docker:"):
        return None
    kind, _, rest = source_ref.removeprefix("docker:").partition(":")
    if kind not in {"compose", "name"}:
        return None
    parts = [_without_release(part) for part in rest.split(":")]
    return f"{kind}:{':'.join(parts)}" if all(parts) else None


def container_names(
    services: Iterable[Service], observations: Iterable[DockerHealthObservation]
) -> dict[str, str]:
    """The container name each bound service currently has."""

    names: dict[str, str] = {}
    for item in sorted(observations, key=lambda item: item.name):
        names.setdefault(item.stable_source_ref, item.name)
    return {
        service.id: names[service.source_ref]
        for service in services
        if service.source_ref and service.source_ref in names
    }


def find_moves(
    services: list[Service],
    observations: list[DockerHealthObservation],
    known_names: Mapping[str, str],
) -> list[ContainerMove]:
    """Services whose container is gone or stopped and that have one clear successor."""

    bound = {service.source_ref for service in services if service.source_ref}
    present: dict[str, list[DockerHealthObservation]] = {}
    for item in observations:
        present.setdefault(item.stable_source_ref, []).append(item)
    # A container that already belongs to a record, also a retired one, is taken.
    free = [
        item
        for item in observations
        if item.stable_source_ref not in bound
        and item.state.casefold() == "running"
        and (item.health or "healthy").casefold() == "healthy"
    ]

    claims: dict[str, list[ContainerMove]] = {}
    for service in services:
        ref = service.source_ref or ""
        family = container_family(ref)
        if family is None or service.lifecycle != DiscoveryLifecycle.ACTIVE:
            continue
        current = present.get(ref, [])
        if any(item.state.casefold() not in _STOPPED_STATES for item in current):
            continue
        # A stopped container may be a real outage. Only a successor that proves
        # its own health may take over; otherwise the outage would be hidden.
        options = [item for item in free if item.health is not None] if current else free
        name = known_names.get(service.id, "").casefold()
        matches = [item for item in options if item.name.casefold() == name] or [
            item for item in options if container_family(item.stable_source_ref) == family
        ]
        if len({item.stable_source_ref for item in matches}) != 1:
            continue
        target = min(matches, key=lambda item: item.name)
        claims.setdefault(target.stable_source_ref, []).append(
            ContainerMove(
                service_id=service.id,
                service_name=service.name,
                old_ref=ref,
                new_ref=target.stable_source_ref,
                container_name=target.name,
                compose_project=target.compose_project,
            )
        )
    return [moves[0] for moves in claims.values() if len(moves) == 1]
