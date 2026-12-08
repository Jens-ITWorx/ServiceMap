"""v1.6.3 conditional GET and short-lived cache for the semantic topology."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient

from app import main as main_module
from app.discovery import DiscoveryManager
from app.discovery_store import DiscoveryStore
from app.models import (
    EvidenceProvider,
    EvidenceScope,
    HealthEvidence,
    HealthStatus,
    SemanticTopology,
)
from app.response_cache import (
    GENERATED_AT_HEADER,
    RepresentationCache,
    etag_matches,
    next_freshness_boundary,
    representation,
)
from app.store import Store


def _topology(at: datetime, coverage: dict[str, int]) -> SemanticTopology:
    return SemanticTopology(generated_at=at, monitoring_coverage=coverage)


def test_representation_body_is_the_model_and_etag_ignores_generated_at() -> None:
    first = representation(_topology(datetime(2026, 11, 15, 10, tzinfo=UTC), {"docker": 3}))
    later = representation(_topology(datetime(2026, 11, 15, 11, tzinfo=UTC), {"docker": 3}))
    changed = representation(_topology(datetime(2026, 11, 15, 11, tzinfo=UTC), {"docker": 4}))

    body = json.loads(first.body)
    assert body == json.loads(_topology(datetime(2026, 11, 15, 10, tzinfo=UTC), {"docker": 3}).model_dump_json())
    assert first.etag == later.etag
    assert first.etag != changed.etag
    assert first.generated_at.startswith("2026-11-15T10:00:00")


def test_if_none_match_parsing() -> None:
    tag = '"abc"'
    assert etag_matches('"abc"', tag)
    assert etag_matches('W/"abc"', tag)
    assert etag_matches('"zzz", "abc"', tag)
    assert etag_matches("*", tag)
    assert not etag_matches('"zzz"', tag)
    assert not etag_matches(None, tag)
    assert not etag_matches("", tag)


def test_freshness_boundary_is_the_next_fresh_stale_or_expired_transition() -> None:
    now = datetime(2026, 11, 15, 12, tzinfo=UTC)

    def claim(observed_offset: int, valid_offset: int) -> HealthEvidence:
        return HealthEvidence(
            id=f"ev-{observed_offset}-{valid_offset}",
            subject_type="service",
            subject_id="svc",
            provider=EvidenceProvider.DOCKER,
            status=HealthStatus.HEALTHY,
            scope=EvidenceScope.COMPONENT,
            confidence=0.9,
            observed_at=now + timedelta(seconds=observed_offset),
            valid_until=now + timedelta(seconds=valid_offset),
            received_at=now,
        )

    # Fresh until +90 s; a stale claim expires at +20 s (valid_until -40 + ttl 60).
    assert next_freshness_boundary([claim(-60, 90), claim(-100, -40)], now) == now + timedelta(seconds=20)
    # Long expired claims never produce a boundary.
    assert next_freshness_boundary([claim(-500, -400)], now) is None
    assert next_freshness_boundary([], now) is None


def test_cache_is_invalidated_by_events_age_and_boundaries() -> None:
    clock = [100.0]
    cache = RepresentationCache(max_age_seconds=10.0, clock=lambda: clock[0])
    value = representation(_topology(datetime(2026, 11, 15, tzinfo=UTC), {}))

    cache.put("k", revision=5, value=value)
    assert cache.get("k", 5) is value
    assert cache.get("k", 6) is None  # an event was published since
    cache.put("k", revision=6, value=value)
    clock[0] += 10.0
    assert cache.get("k", 6) is None  # aged out
    cache.put("k", revision=6, value=value, valid_for_seconds=2.0)
    clock[0] += 2.5
    assert cache.get("k", 6) is None  # freshness boundary crossed
    cache.put("k", revision=6, value=value, valid_for_seconds=0.0)
    assert cache.get("k", 6) is None  # already at a boundary: not cached


def test_semantic_endpoint_supports_conditional_get(tmp_path: Path) -> None:
    main_module.store = Store(str(tmp_path / "servicemap.db"))
    main_module.discovery_store = DiscoveryStore(main_module.store)
    main_module.discovery_manager = DiscoveryManager(main_module.store, main_module.discovery_store)
    main_module.semantic_cache.clear()
    client = TestClient(main_module.app)
    created = client.post(
        "/api/v1/services", json={"name": "API", "kind": "http", "url": "https://api.test"}
    )
    assert created.status_code == 201

    first = client.get("/api/v1/topology/semantic")
    assert first.status_code == 200
    etag = first.headers["etag"]
    assert first.headers["cache-control"] == "no-cache"
    assert first.headers[GENERATED_AT_HEADER]
    assert [item["name"] for item in first.json()["components"]] == ["API"]

    # Unchanged: 304 without a body, even after the short cache would expire.
    main_module.semantic_cache.clear()
    unchanged = client.get("/api/v1/topology/semantic", headers={"If-None-Match": etag})
    assert unchanged.status_code == 304
    assert unchanged.content == b""
    assert unchanged.headers["etag"] == etag
    assert unchanged.headers[GENERATED_AT_HEADER]

    # A topology change publishes an event, invalidates the cache and the tag.
    assert client.post(
        "/api/v1/services", json={"name": "Worker", "kind": "http", "url": "https://worker.test"}
    ).status_code == 201
    changed = client.get("/api/v1/topology/semantic", headers={"If-None-Match": etag})
    assert changed.status_code == 200
    assert changed.headers["etag"] != etag
    assert sorted(item["name"] for item in changed.json()["components"]) == ["API", "Worker"]
