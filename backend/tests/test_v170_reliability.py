"""v1.7 regressions: honest incidents, delivery, restore, scheduling and limits."""

from __future__ import annotations

import asyncio
import ssl
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app import alerts as alerts_module
from app import auth, observation, probes, scheduler
from app import main as main_module
from app.alerts import AlertManager, AlertSettingsUpdate
from app.backups import BackupManager
from app.discovery import DiscoveryManager
from app.discovery_store import DiscoveryStore
from app.incidents import incident_overview, sync_incidents
from app.loops import loop_registry
from app.models import (
    HealthStatus,
    IncidentRecord,
    IncidentStatus,
    ProbeResult,
    Service,
    ServiceCreate,
    ServiceKind,
)
from app.store import Store


def _store(tmp_path: Path) -> Store:
    return Store(str(tmp_path / "servicemap.db"))


def _add(store: Store, name: str, **values) -> Service:
    return store.create_service(ServiceCreate(name=name, kind=ServiceKind.TCP, host="svc.test", port=1, **values))


def _probe(store: Store, service: Service, status: HealthStatus, *, age: float = 0) -> None:
    store.save_probe(ProbeResult(
        id=str(uuid4()),
        service_id=service.id,
        status=status,
        latency_ms=1,
        detail="test",
        checked_at=datetime.now(UTC) - timedelta(seconds=age),
        trigger="scheduled",
    ))


def _expire_evidence(store: Store, seconds_ago: float) -> None:
    moment = datetime.now(UTC) - timedelta(seconds=seconds_ago)
    with store._connect() as db:
        db.execute(
            "UPDATE health_evidence SET observed_at = ?, valid_until = ?",
            ((moment - timedelta(seconds=60)).isoformat(), moment.isoformat()),
        )


@pytest.fixture()
def api(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    main_module.store = _store(tmp_path)
    main_module.discovery_store = DiscoveryStore(main_module.store)
    main_module.discovery_manager = DiscoveryManager(main_module.store, main_module.discovery_store)
    main_module.semantic_cache.clear()
    monkeypatch.setenv("SERVICEMAP_DB", str(tmp_path / "servicemap.db"))
    monkeypatch.setenv("SERVICEMAP_AUTH_MODE", "disabled")
    monkeypatch.delenv("SERVICEMAP_ALLOWED_HOSTS", raising=False)
    auth.reset_token_cache()
    return TestClient(main_module.app)


# -- incidents ---------------------------------------------------------------


def test_expired_evidence_never_counts_as_recovery(tmp_path: Path) -> None:
    store = _store(tmp_path)
    service = _add(store, "Database")
    _probe(store, service, HealthStatus.DOWN)
    assert [item.status for item in store.list_incidents()] == [IncidentStatus.OPEN]

    _expire_evidence(store, seconds_ago=300)
    sync_incidents(store)
    assert store.service_health(service.id) == HealthStatus.UNKNOWN
    assert [item.status for item in store.list_incidents()] == [IncidentStatus.OPEN]

    _expire_evidence(store, seconds_ago=2 * 3600)
    sync_incidents(store)
    closed = store.list_incidents()[0]
    assert closed.status == IncidentStatus.RESOLVED
    assert closed.resolution == "no_evidence"
    assert "zonder bevestigd herstel" in store.incident_timeline(closed.id)[-1].message


def test_observed_recovery_is_recorded_as_recovered(tmp_path: Path) -> None:
    store = _store(tmp_path)
    service = _add(store, "Database")
    _probe(store, service, HealthStatus.DOWN, age=60)
    for age in (30, 20, 10, 0):
        _probe(store, service, HealthStatus.HEALTHY, age=age)
    closed = store.list_incidents()[0]
    assert closed.status == IncidentStatus.RESOLVED
    assert closed.resolution == "recovered"


def test_probe_evidence_outlives_the_services_own_interval(tmp_path: Path) -> None:
    store = _store(tmp_path)
    service = _add(store, "Slow", interval_seconds=600)
    _probe(store, service, HealthStatus.DOWN, age=500)
    assert store.service_health(service.id) == HealthStatus.DOWN


@pytest.mark.parametrize(("middle", "roots"), [
    (None, {"PostgreSQL"}),
    (HealthStatus.DEGRADED, {"PostgreSQL"}),
    # A healthy API shows that the database outage did not reach the site through it.
    (HealthStatus.HEALTHY, {"PostgreSQL", "Web"}),
])
def test_root_cause_follows_the_whole_chain(tmp_path: Path, middle: HealthStatus | None, roots: set[str]) -> None:
    store = _store(tmp_path)
    database = _add(store, "PostgreSQL")
    api_service = _add(store, "Api", depends_on=[database.id])
    web = _add(store, "Web", depends_on=[api_service.id])
    _probe(store, database, HealthStatus.DOWN)
    if middle is not None:
        _probe(store, api_service, middle)
    _probe(store, web, HealthStatus.DOWN)
    assert {item.service_name for item in incident_overview(store).candidates} == roots


def test_docker_only_outage_opens_an_incident(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = _store(tmp_path)
    store.create_service(ServiceCreate(
        name="Worker", kind=ServiceKind.TCP, monitoring_enabled=False, monitoring_state="observed",
        source_type="docker", source_ref="docker:worker",
    ))
    container = SimpleNamespace(
        stable_source_ref="docker:worker", name="worker", state="exited", health=None,
        healthcheck_present=False, container_id="1",
    )
    monkeypatch.setattr(observation, "observe_container_health", lambda host: [container])
    observation.ObservationManager(store, interval_seconds=60).refresh()
    assert [item.root_service_name for item in store.list_incidents()] == ["Worker"]


def _incident(index: int, status: IncidentStatus, detected: datetime) -> IncidentRecord:
    resolved = detected + timedelta(minutes=1) if status == IncidentStatus.RESOLVED else None
    return IncidentRecord(
        id=f"inc-{index}", status=status, root_service_id=f"svc-{index}", root_service_name="x",
        started_at=detected, detected_at=detected, resolved_at=resolved, title="x is down",
        root_cause_reason="x", latest_update_at=resolved or detected,
    )


def test_incident_pages_retention_and_complete_active_list(api: TestClient) -> None:
    store = main_module.store
    now = datetime.now(UTC)
    store.upsert_incident(_incident(0, IncidentStatus.OPEN, now))
    with store._connect() as db:
        columns = [row["name"] for row in db.execute("PRAGMA table_info(incidents)") if row["name"] != "id"]
        db.execute(
            f"WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 129) "
            f"INSERT INTO incidents (id, {', '.join(columns)}) "
            f"SELECT 'copy-' || i, {', '.join(columns)} FROM incidents, n"
        )
    assert len(store.list_incidents(active_only=True)) == 130
    with store._connect() as db:
        db.execute("DELETE FROM incidents")

    for index in range(5):
        store.upsert_incident(_incident(index, IncidentStatus.RESOLVED, now - timedelta(days=index * 100)))
    first = api.get("/api/v1/incidents", params={"limit": 2}).json()
    assert first["total_incidents"] == 5
    assert [item["id"] for item in first["incidents"]] == ["inc-0", "inc-1"]
    older = api.get(
        "/api/v1/incidents", params={"limit": 2, "before": first["incidents"][-1]["detected_at"]}
    ).json()
    assert [item["id"] for item in older["incidents"]] == ["inc-2", "inc-3"]

    assert store.prune_incidents(0) == 0
    assert store.prune_incidents(365) == 1
    assert store.incident_count() == 4


# -- alerts ------------------------------------------------------------------


@pytest.fixture()
def sent(monkeypatch: pytest.MonkeyPatch) -> list[httpx.Request]:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, json={})

    real_client = httpx.Client
    monkeypatch.setattr(
        alerts_module.httpx, "Client",
        lambda *args, **kwargs: real_client(*args, **{**kwargs, "transport": httpx.MockTransport(handler)}),
    )
    return requests


def test_accented_name_reaches_ntfy_and_does_not_stop_the_others(tmp_path: Path, sent: list[httpx.Request]) -> None:
    store = _store(tmp_path)
    manager = AlertManager(store)
    manager.update(AlertSettingsUpdate(enabled=True, ntfy_topic="t", delay_seconds=0))
    for name in ("Plain", "Café", "Other"):
        _probe(store, _add(store, name), HealthStatus.DOWN)

    assert manager.run_cycle(datetime.now(UTC) + timedelta(seconds=1)) == 3
    from email.header import decode_header, make_header

    titles = {str(make_header(decode_header(request.headers["Title"]))) for request in sent}
    assert any("Café" in title for title in titles) and len(titles) == 3


def test_unexpected_send_error_is_isolated_and_visible(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = _store(tmp_path)
    manager = AlertManager(store)
    manager.update(AlertSettingsUpdate(enabled=True, ntfy_topic="t", delay_seconds=0))
    for name in ("One", "Two"):
        _probe(store, _add(store, name), HealthStatus.DOWN)
    real_send = manager._send
    calls: list[str] = []

    def flaky(title: str, *args, **kwargs) -> None:
        calls.append(title)
        if len(calls) == 1:
            raise TypeError("unexpected")

    monkeypatch.setattr(manager, "_send", flaky)
    assert manager.run_cycle(datetime.now(UTC) + timedelta(seconds=1)) == 1
    assert len(calls) == 2

    monkeypatch.setattr(manager, "_send", real_send)
    real_client = httpx.Client
    refuse = httpx.MockTransport(lambda request: httpx.Response(403))
    monkeypatch.setattr(
        alerts_module.httpx, "Client", lambda *args, **kwargs: real_client(*args, **{**kwargs, "transport": refuse})
    )
    assert manager.send_test().ok is False
    assert "403" in (manager.view().delivery_error or "")


def test_unconfirmed_closure_is_not_announced_as_recovery(tmp_path: Path, sent: list[httpx.Request]) -> None:
    store = _store(tmp_path)
    manager = AlertManager(store)
    manager.update(AlertSettingsUpdate(enabled=True, ntfy_topic="t", delay_seconds=0))
    _probe(store, _add(store, "Database"), HealthStatus.DOWN)
    manager.run_cycle(datetime.now(UTC) + timedelta(seconds=1))
    _expire_evidence(store, seconds_ago=2 * 3600)
    sync_incidents(store)
    manager.run_cycle(datetime.now(UTC) + timedelta(seconds=2))
    assert sent[-1].headers["Title"].startswith("Gesloten")
    assert "niet bevestigd" in sent[-1].content.decode()


# -- backups -----------------------------------------------------------------


def test_restoring_an_older_schema_upgrades_it_immediately(tmp_path: Path) -> None:
    import sqlite3
    from contextlib import closing

    store = _store(tmp_path)
    discovery = DiscoveryStore(store)
    alerts = AlertManager(store)
    _add(store, "API")
    manager = BackupManager(store)
    backup = manager.create()
    with closing(sqlite3.connect(manager.path_for(backup.name))) as db:
        for table in ("maintenance_windows", "alert_log", "settings", "topology_suggestions"):
            db.execute(f"DROP TABLE {table}")
        db.execute("ALTER TABLE services DROP COLUMN domain")
        db.execute("ALTER TABLE incidents DROP COLUMN resolution")
        db.commit()

    manager.restore(backup.name)

    assert [item.name for item in store.list_services()] == ["API"]
    assert store.maintenance_windows() == {} and store.list_incidents() == []
    assert alerts.settings().enabled is False and discovery.list_suggestions() == []


def test_failed_upgrade_puts_the_previous_data_back(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = _store(tmp_path)
    manager = BackupManager(store)
    backup = manager.create()
    _add(store, "Current")
    real, calls = store.migrate, []

    def broken_once() -> None:
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError("boom")
        real()

    monkeypatch.setattr(store, "migrate", broken_once)
    with pytest.raises(RuntimeError, match="teruggezet"):
        manager.restore(backup.name)
    assert [item.name for item in store.list_services()] == ["Current"]


def test_restarts_do_not_push_out_daily_backups(tmp_path: Path) -> None:
    manager = BackupManager(_store(tmp_path), keep=3)
    start = datetime(2026, 12, 1, tzinfo=UTC)
    for day in range(3):
        manager.create(now=start + timedelta(days=day))
    for restart in range(1, 5):
        manager.create(now=start + timedelta(days=2, minutes=restart))
    assert {item.created_at.day for item in manager.list()} == {1, 2, 3}

    latest = start + timedelta(days=2, minutes=4)
    assert manager.create_if_due(timedelta(hours=24), now=latest + timedelta(hours=23)) is None
    assert manager.create_if_due(timedelta(hours=24), now=latest + timedelta(hours=24)) is not None


# -- scheduling, readiness and probes ------------------------------------------


def test_probe_loop_keeps_each_interval_and_reports_readiness(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = _store(tmp_path)
    _add(store, "Fast", interval_seconds=5)
    clock = {"now": 1000.0}
    probed: list[float] = []
    registered: list[str] = []

    async def fake_sleep(seconds: float) -> None:
        registered.extend(item["name"] for item in loop_registry.snapshot())
        clock["now"] += seconds
        if clock["now"] >= 1021:
            raise asyncio.CancelledError

    async def fake_probe_many(services, **_):
        probed.append(clock["now"])
        return []

    async def inline(function, *args):
        return function(*args)

    monkeypatch.setattr(scheduler, "monotonic", lambda: clock["now"])
    monkeypatch.setattr(scheduler, "probe_many", fake_probe_many)
    monkeypatch.setattr(scheduler, "asyncio", SimpleNamespace(
        sleep=fake_sleep, to_thread=inline, CancelledError=asyncio.CancelledError
    ))
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(scheduler.scheduled_probe_loop(
            store, interval_seconds=4, timeout_seconds=1, retries=0, concurrency=1, retention_days=30
        ))
    assert probed == [1000, 1005, 1010, 1015, 1020]
    assert "probes" in registered
    assert "probes" not in [item["name"] for item in loop_registry.snapshot()]


@pytest.mark.parametrize(("code", "text"), [
    (10, "verlopen"), (62, "hostnaam"), (18, "niet vertrouwd"), (1, "ongeldig"),
])
def test_certificate_errors_name_the_real_problem(code: int, text: str) -> None:
    error = ssl.SSLCertVerificationError("certificate verify failed")
    error.verify_code = code
    assert text in probes._certificate_error(error)


# -- API guards ----------------------------------------------------------------


def test_forwarded_host_cannot_bypass_the_allow_list(api: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SERVICEMAP_ALLOWED_HOSTS", "servicemap.lan")
    get = lambda **headers: api.get("/api/v1/services", headers=headers).status_code
    assert get(Host="evil.example", **{"X-Forwarded-Host": "localhost"}) == 400
    assert get(Host="evil.example", **{"X-Forwarded-Host": "servicemap.lan"}) == 400
    assert get(Host="127.0.0.1:8000", **{"X-Forwarded-Host": "evil.example"}) == 400
    assert get(Host="servicemap.lan", **{"X-Forwarded-Host": "servicemap.lan"}) == 200
    assert get(Host="127.0.0.1:8000") == 200


def test_large_topology_is_compressed_and_open_suggestions_are_counted(api: TestClient) -> None:
    for index in range(20):
        _add(main_module.store, f"Service {index}")
    response = api.get("/api/v1/topology/semantic", headers={"Accept-Encoding": "gzip"})
    assert response.headers["content-encoding"] == "gzip"
    assert api.get(
        "/api/v1/topology/semantic", headers={"Accept-Encoding": "gzip", "If-None-Match": response.headers["etag"]}
    ).status_code == 304
    assert api.get("/api/v1/discovery/status").json()["open_suggestions"] == 0
