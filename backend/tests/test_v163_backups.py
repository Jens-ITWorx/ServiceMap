"""v1.6.3 verified backups, rotation, legacy cleanup and online restore."""

from __future__ import annotations

import os
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import auth
from app import main as main_module
from app.backups import BackupManager
from app.discovery import DiscoveryManager
from app.discovery_store import DiscoveryStore
from app.models import ServiceCreate, ServiceKind
from app.store import Store


def _store(tmp_path: Path) -> Store:
    return Store(str(tmp_path / "servicemap.db"))


def _add(store: Store, name: str) -> None:
    store.create_service(ServiceCreate(name=name, kind=ServiceKind.HTTP, url=f"https://{name.lower()}.test"))


def test_backup_is_verified_listed_and_rotated(tmp_path: Path) -> None:
    store = _store(tmp_path)
    _add(store, "API")
    manager = BackupManager(store, keep=2)
    start = datetime(2026, 11, 18, 3, 0, tzinfo=UTC)
    names = [manager.create(now=start + timedelta(days=day)).name for day in range(3)]

    listed = manager.list()
    assert [item.name for item in listed] == list(reversed(names))[:2]  # newest two kept
    assert not (manager.directory / names[0]).exists()
    copy = Store(str(manager.directory / names[-1]))
    assert [item.name for item in copy.list_services()] == ["API"]

    with pytest.raises(ValueError):
        manager.path_for("../servicemap.db")
    with pytest.raises(ValueError):
        manager.path_for("servicemap-backup-20990101T000000Z.db")


def test_legacy_preupgrade_copies_are_pruned_to_the_newest_two(tmp_path: Path) -> None:
    store = _store(tmp_path)
    legacy = [
        "servicemap-v1.2.0-pre-discovery.sqlite3",
        "servicemap-v1.5.0-pre-7ecd9df.sqlite3",
        "servicemap-v1.6.1-pre-20260914.sqlite3",
        "servicemap-v1.6.2-pre-20260923T040250Z.sqlite3",
    ]
    for index, name in enumerate(legacy):
        path = tmp_path / name
        path.write_bytes(b"legacy")
        stamp = time.time() - 10_000 + index * 100
        os.utime(path, (stamp, stamp))
    (tmp_path / "servicemap-v1.6.1-pre-20260914.sqlite3-wal").write_bytes(b"")
    (tmp_path / "servicemap-v1.2.0-pre-discovery.sqlite3-shm").write_bytes(b"")
    unrelated = tmp_path / "notes-v1.0.0-pre-x.sqlite3"
    unrelated.write_bytes(b"keep")

    BackupManager(store, legacy_keep=2).create()

    remaining = sorted(path.name for path in tmp_path.iterdir() if path.is_file())
    assert "servicemap-v1.6.2-pre-20260923T040250Z.sqlite3" in remaining
    assert "servicemap-v1.6.1-pre-20260914.sqlite3" in remaining
    assert "servicemap-v1.6.1-pre-20260914.sqlite3-wal" in remaining  # sidecar of a kept copy
    assert "servicemap-v1.2.0-pre-discovery.sqlite3" not in remaining
    assert "servicemap-v1.2.0-pre-discovery.sqlite3-shm" not in remaining
    assert "servicemap-v1.5.0-pre-7ecd9df.sqlite3" not in remaining
    assert unrelated.exists()
    assert "servicemap.db" in remaining


def test_restore_replaces_live_data_after_a_safety_copy(tmp_path: Path) -> None:
    store = _store(tmp_path)
    _add(store, "API")
    manager = BackupManager(store)
    backup = manager.create(now=datetime(2026, 11, 18, 3, 0, tzinfo=UTC))
    _add(store, "Added later")
    assert len(store.list_services()) == 2

    safety = manager.restore(backup.name)

    assert [item.name for item in store.list_services()] == ["API"]
    assert safety.kind == "pre-restore"
    safety_copy = Store(str(manager.directory / safety.name))
    assert sorted(item.name for item in safety_copy.list_services()) == ["API", "Added later"]


def test_restoring_oldest_safety_copy_rotates_after_restore(tmp_path: Path) -> None:
    store = _store(tmp_path)
    manager = BackupManager(store, keep=1)
    _add(store, "API")
    source = manager.create("pre-restore", now=datetime(2025, 1, 1, tzinfo=UTC))
    _add(store, "Worker")

    safety = manager.restore(source.name)

    assert [item.name for item in store.list_services()] == ["API"]
    assert [item.name for item in manager.list()] == [safety.name]
    saved = Store(str(manager.path_for(safety.name)))
    assert sorted(item.name for item in saved.list_services()) == ["API", "Worker"]


def test_failed_backup_is_never_published(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    manager = BackupManager(_store(tmp_path))
    monkeypatch.setattr(manager, "_verify", lambda path: False)

    with pytest.raises(RuntimeError, match="integriteitscontrole"):
        manager.create()

    assert list(manager.directory.iterdir()) == []


def test_backup_routes_need_the_token(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    main_module.store = _store(tmp_path)
    main_module.discovery_store = DiscoveryStore(main_module.store)
    main_module.discovery_manager = DiscoveryManager(main_module.store, main_module.discovery_store)
    main_module.semantic_cache.clear()
    monkeypatch.setenv("SERVICEMAP_DB", str(tmp_path / "servicemap.db"))
    monkeypatch.setenv("SERVICEMAP_AUTH_MODE", "token")
    monkeypatch.delenv("SERVICEMAP_ADMIN_TOKEN_FILE", raising=False)
    auth.reset_token_cache()
    client = TestClient(main_module.app)
    try:
        assert client.get("/api/v1/backups").status_code == 401
        headers = {"Authorization": f"Bearer {auth.admin_token()}"}
        _add(main_module.store, "API")
        created = client.post("/api/v1/backups", headers=headers)
        assert created.status_code == 201
        name = created.json()["name"]
        assert [item["name"] for item in client.get("/api/v1/backups", headers=headers).json()] == [name]
        assert client.get(f"/api/v1/backups/{name}").status_code == 401
        download = client.get(f"/api/v1/backups/{name}", headers=headers)
        assert download.status_code == 200 and download.content[:15] == b"SQLite format 3"
        assert client.get("/api/v1/backups/..%2Fservicemap.db", headers=headers).status_code == 404

        _add(main_module.store, "Temporary")
        restored = client.post(f"/api/v1/backups/{name}/restore", headers=headers)
        assert restored.status_code == 200 and restored.json()["kind"] == "pre-restore"
        assert [item["service"]["name"] for item in client.get("/api/v1/services").json()] == ["API"]
    finally:
        auth.reset_token_cache()
