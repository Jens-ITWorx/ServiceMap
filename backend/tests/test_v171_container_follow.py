"""A service keeps its container when a release renames that container."""

from pathlib import Path

import pytest

from app import observation
from app.container_follow import container_family, find_moves
from app.docker_discovery import AppOpsInventory, DockerHealthObservation, stable_source_ref
from app.health import effective_status
from app.models import (
    HealthStatus,
    MonitoringState,
    Service,
    ServiceCreate,
    ServiceKind,
    ServiceUpdate,
)
from app.observation import ObservationManager
from app.store import Store


def _container(
    name: str, project: str | None = None, service: str | None = None, *, state="running", health="healthy"
) -> DockerHealthObservation:
    labels = {"com.docker.compose.project": project, "com.docker.compose.service": service} if project else {}
    return DockerHealthObservation(
        container_id=name[:12],
        name=name,
        stable_source_ref=stable_source_ref(name, labels),
        state=state,
        health=health,
        healthcheck_present=health is not None,
        compose_project=project,
    )


@pytest.fixture
def store(tmp_path: Path) -> Store:
    return Store(str(tmp_path / "servicemap.db"))


def _service(store: Store, name: str, ref: str, **values) -> Service:
    return store.create_service(ServiceCreate(
        name=name,
        kind=ServiceKind.TCP,
        host="svc.test",
        port=1,
        monitoring_state=MonitoringState.DOCKER_HEALTH,
        source_type="docker",
        source_ref=ref,
        **values,
    ))


@pytest.fixture
def cycle(store: Store, monkeypatch):
    manager = ObservationManager(store, interval_seconds=60)
    monkeypatch.setattr(
        observation, "appops_inventory", lambda _url: AppOpsInventory(available=False, detail="uit", by_container={})
    )

    def run(*containers: DockerHealthObservation) -> None:
        monkeypatch.setattr(observation, "observe_container_health", lambda _host: list(containers))
        manager.refresh()

    return run


@pytest.mark.parametrize(
    ("ref", "family"),
    [
        ("docker:compose:pulse-v1-5-0-6f851a7:api", "compose:pulse:api"),
        ("docker:compose:pulse-v1-6-0-7dec6ff:api", "compose:pulse:api"),
        ("docker:compose:pulse:api", "compose:pulse:api"),
        ("docker:name:web-444e61253bf6-1", "name:web-1"),
        ("docker:name:web-v1-5-0-2", "name:web-2"),
        ("docker:name:app-20261224", "name:app"),
        # Ordinary names stay as they are, also when they look like hex.
        ("docker:name:postgres-17", "name:postgres-17"),
        ("docker:name:defaced-facade", "name:defaced-facade"),
        ("docker:name:6f851a7", None),
        ("docker:0123456789ab@image", None),
        ("manual:thing", None),
    ],
)
def test_family_ignores_only_versions_and_build_hashes(ref, family):
    assert container_family(ref) == family


def test_a_release_with_a_new_project_name_is_followed_after_two_cycles(store, cycle):
    old_project, new_project = "pulse-v1-5-0-6f851a7", "pulse-v1-6-0-7dec6ff"
    old = _container(f"{old_project}-api-1", old_project, "api")
    new = _container(f"{new_project}-api-1", new_project, "api")
    service = _service(store, "Pulse API", old.stable_source_ref)
    cycle(old)
    cycle(new)
    assert store.get_service(service.id).source_ref == old.stable_source_ref
    cycle(new)
    followed = store.get_service(service.id)
    assert followed.source_ref == new.stable_source_ref
    assert followed.compose_project == "pulse-v1-6-0-7dec6ff"
    assert effective_status(followed, store) == HealthStatus.HEALTHY


def test_the_same_container_name_is_followed_to_another_project(store, cycle):
    service = _service(store, "Mediarr", "docker:compose:mediarr:mediarr")
    cycle(_container("mediarr", "mediarr", "mediarr"))
    for _ in range(2):
        cycle(_container("mediarr"))
    assert store.get_service(service.id).source_ref == "docker:name:mediarr"


def test_a_change_of_capitals_does_not_break_the_name(store):
    service = _service(store, "Widefrog", "docker:name:widefrog")
    moves = find_moves([service], [_container("widefrog", "widefrog", "widefrog")], {service.id: "Widefrog"})
    assert [move.new_ref for move in moves] == ["docker:compose:widefrog:widefrog"]


def test_replicas_keep_their_own_number(store, cycle):
    one = _service(store, "Web 1", "docker:name:web-444e61253bf6-1")
    two = _service(store, "Web 2", "docker:name:web-444e61253bf6-2")
    for _ in range(2):
        cycle(_container("web-a730980b6f34-2"), _container("web-a730980b6f34-1"))
    assert store.get_service(one.id).source_ref == "docker:name:web-a730980b6f34-1"
    assert store.get_service(two.id).source_ref == "docker:name:web-a730980b6f34-2"


def test_a_stopped_container_gives_way_only_to_a_proven_successor(store, cycle):
    old = _container("web-444e61253bf6-1", state="exited", health="unhealthy")
    service = _service(store, "Web", old.stable_source_ref)
    for _ in range(3):
        cycle(old, _container("web-a730980b6f34-1", health=None))
    assert store.get_service(service.id).source_ref == old.stable_source_ref
    for _ in range(2):
        cycle(old, _container("web-a730980b6f34-1"))
    assert store.get_service(service.id).source_ref == "docker:name:web-a730980b6f34-1"
    # The outage of the previous container does not linger on the new one.
    evidence = store.health_evidence_for_service(service.id)
    assert {item.provider_ref for item in evidence if item.active} == {"docker:name:web-a730980b6f34-1"}


@pytest.mark.parametrize("state", ["running", "restarting", "paused"])
def test_a_container_that_still_exists_is_never_left(store, state):
    service = _service(store, "Web", "docker:name:web-444e61253bf6")
    current = _container("web-444e61253bf6", state=state, health="unhealthy")
    assert find_moves([service], [current, _container("web-a730980b6f34")], {}) == []


def test_ambiguity_is_left_to_a_person(store):
    service = _service(store, "Web", "docker:name:web-444e61253bf6")
    two = [_container("web-a730980b6f34"), _container("web-b111980b6f34")]
    assert find_moves([service], two, {}) == []
    twin = _service(store, "Web oud", "docker:name:web-555e61253bf6")
    assert find_moves([service, twin], two[:1], {}) == []


def test_taken_unhealthy_and_retired_are_left_alone(store):
    service = _service(store, "Web", "docker:name:web-444e61253bf6")
    successor = _container("web-a730980b6f34")
    assert find_moves([service], [successor], {})
    assert find_moves([service], [_container("web-a730980b6f34", health="starting")], {}) == []
    assert find_moves([service], [_container("web-a730980b6f34", state="exited")], {}) == []
    owner = _service(store, "Web nieuw", successor.stable_source_ref)
    assert find_moves([service, owner], [successor], {}) == []
    retired = service.model_copy(update={"lifecycle": "retired"})
    assert find_moves([retired], [successor], {}) == []


def test_a_change_made_by_a_person_wins(store):
    service = _service(store, "Web", "docker:name:web")
    payload = ServiceUpdate.model_validate(service.model_dump())
    payload.source_ref = "docker:name:chosen"
    store.update_service(service.id, payload)
    assert not store.move_service_to_container(
        service.id, old_ref="docker:name:web", new_ref="docker:name:other", compose_project=None, container_name="other"
    )
    assert store.get_service(service.id).source_ref == "docker:name:chosen"
