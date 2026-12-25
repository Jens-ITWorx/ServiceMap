"""A short refusal by the Docker broker must not cost a whole observation cycle."""

from datetime import UTC, datetime, timedelta

import pytest

from app import evidence, observation
from app import store as store_module
from app.docker_discovery import AppOpsInventory, DockerHealthObservation
from app.health import effective_status
from app.models import HealthStatus, MonitoringState, ServiceCreate, ServiceKind
from app.store import Store


@pytest.fixture(autouse=True)
def no_waiting(monkeypatch):
    waits: list[float] = []
    monkeypatch.setattr(observation.time, "sleep", waits.append)
    return waits


def test_a_short_refusal_is_retried_within_the_same_cycle(monkeypatch, no_waiting):
    answers = [RuntimeError("HTTP 503"), RuntimeError("HTTP 503"), ["container"]]

    def observe(_host):
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(observation, "observe_container_health", observe)
    assert observation.observe_docker("unix:///x") == ["container"]
    assert no_waiting == [1.0, 3.0]


def test_a_lasting_failure_is_still_reported(monkeypatch, no_waiting):
    calls = []

    def observe(_host):
        calls.append(1)
        raise RuntimeError("HTTP 503")

    monkeypatch.setattr(observation, "observe_container_health", observe)
    with pytest.raises(RuntimeError, match="HTTP 503"):
        observation.observe_docker("unix:///x")
    assert len(calls) == len(observation.DOCKER_RETRY_DELAYS_SECONDS) + 1


def test_a_configuration_error_is_not_retried(monkeypatch, no_waiting):
    def observe(_host):
        raise ValueError("docker_host must use unix://")

    monkeypatch.setattr(observation, "observe_container_health", observe)
    with pytest.raises(ValueError):
        observation.observe_docker("nope")
    assert no_waiting == []


def test_failed_cycles_in_a_row_do_not_turn_a_service_unknown(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "servicemap.db"))
    service = store.create_service(ServiceCreate(
        name="API", kind=ServiceKind.TCP, host="svc.test", port=1,
        monitoring_state=MonitoringState.DOCKER_HEALTH, source_type="docker", source_ref="docker:name:api",
    ))
    clock = [datetime(2026, 12, 24, 22, 0, tzinfo=UTC)]
    for module, name in ((observation, "utc_now"), (evidence, "utc_now"), (store_module, "_now")):
        monkeypatch.setattr(module, name, lambda: clock[0])
    monkeypatch.setattr(observation, "appops_inventory", lambda _url: AppOpsInventory({}, False, "uit"))
    working = [True]

    def observe(_host):
        if not working[0]:
            raise RuntimeError("HTTP 503")
        return [DockerHealthObservation("abc", "api", "docker:name:api", "running", "healthy", True)]

    monkeypatch.setattr(observation, "observe_container_health", observe)
    manager = observation.ObservationManager(store, interval_seconds=60)
    # Whatever the moment of the last rewrite, the next failures are survived.
    for successes in (1, 2, 3):
        working[0] = True
        for _ in range(successes):
            manager.refresh()
            clock[0] += timedelta(seconds=60)
        working[0] = False
        manager.refresh()
        clock[0] += timedelta(seconds=100)  # a failing cycle takes longer
        manager.refresh()
        assert effective_status(store.get_service(service.id), store) == HealthStatus.HEALTHY
    clock[0] += timedelta(minutes=10)
    assert effective_status(store.get_service(service.id), store) == HealthStatus.UNKNOWN
