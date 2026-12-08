"""Verified, rotated SQLite backups and online restore.

* Backups are written with ``VACUUM INTO`` (a consistent, compacted copy
  taken inside a read transaction, safe while ServiceMap runs) to
  ``<data dir>/backups`` and checked with ``PRAGMA quick_check`` before
  they count. A copy that fails the check is deleted, never kept.
* Rotation keeps the newest ``keep`` scheduled/manual backups; pre-restore
  safety copies are rotated the same way.
* Restore uses SQLite's online backup API from the chosen file into the
  live database: it is transactional and needs no file swapping under open
  WAL connections. A fresh ``pre-restore`` backup is taken first.
* Legacy pre-upgrade copies (``servicemap-v*-pre-*.sqlite3`` next to the
  database) are pruned to the newest ``legacy_keep`` only after a new
  backup passed its check.
"""

from __future__ import annotations

import os
import re
import sqlite3
import tempfile
import threading
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from pydantic import BaseModel

from .store import Store

_NAME = re.compile(r"^servicemap-(?P<kind>backup|pre-restore)-(?P<stamp>\d{8}T\d{6}Z)\.db$")
_LEGACY = re.compile(r"^servicemap-v\d+\.\d+\.\d+-pre-[A-Za-z0-9T._-]+\.sqlite3$")
# API requests and the scheduler construct separate managers for the same store.
_backup_lock = threading.Lock()


class BackupInfo(BaseModel):
    name: str
    kind: str
    created_at: datetime
    size_bytes: int


class BackupManager:
    def __init__(self, store: Store, *, keep: int = 14, legacy_keep: int = 2) -> None:
        self.store = store
        self.keep = max(1, keep)
        self.legacy_keep = max(0, legacy_keep)

    @property
    def directory(self) -> Path:
        return self.store.path.parent / "backups"

    def list(self) -> list[BackupInfo]:
        if not self.directory.exists():
            return []
        items: list[BackupInfo] = []
        for path in self.directory.iterdir():
            match = _NAME.match(path.name)
            if not match or not path.is_file():
                continue
            created = datetime.strptime(match["stamp"], "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
            items.append(
                BackupInfo(name=path.name, kind=match["kind"], created_at=created, size_bytes=path.stat().st_size)
            )
        return sorted(items, key=lambda item: item.created_at, reverse=True)

    def path_for(self, name: str) -> Path:
        """Resolve a listed backup name; anything else is refused."""

        if not _NAME.match(name):
            raise ValueError("Onbekende back-up")
        path = self.directory / name
        if not path.is_file():
            raise ValueError("Onbekende back-up")
        return path

    def create(self, kind: str = "backup", now: datetime | None = None) -> BackupInfo:
        with _backup_lock:
            backup = self._create(kind, now)
            self._rotate()
            return backup

    def _create(self, kind: str, now: datetime | None = None) -> BackupInfo:
        now = now or datetime.now(UTC)
        self.directory.mkdir(parents=True, exist_ok=True)
        name = f"servicemap-{kind}-{now.strftime('%Y%m%dT%H%M%SZ')}.db"
        target = self.directory / name
        if target.exists():
            raise ValueError("Er bestaat al een back-up met dit tijdstip")
        descriptor, temporary = tempfile.mkstemp(dir=self.directory, suffix=".partial")
        os.close(descriptor)
        pending = Path(temporary)
        try:
            with self.store._connect() as db:
                db.execute("VACUUM INTO ?", (str(pending),))
            if not self._verify(pending):
                raise RuntimeError("De nieuwe back-up faalde de integriteitscontrole en is verwijderd")
            pending.replace(target)
        finally:
            pending.unlink(missing_ok=True)
        self._prune_legacy()
        return next(item for item in self.list() if item.name == name)

    def restore(self, name: str) -> BackupInfo:
        with _backup_lock:
            return self._restore(name)

    def _restore(self, name: str) -> BackupInfo:
        source = self.path_for(name)
        if not self._verify(source):
            raise RuntimeError("De gekozen back-up faalde de integriteitscontrole; er is niets teruggezet")
        if self.store.demo_active():
            raise ValueError("Sluit de demo af voor je een back-up terugzet")
        # The selected source may itself be the oldest pre-restore copy.
        # Rotate only after SQLite has finished reading it.
        safety = self._create("pre-restore")
        # closing(): a sqlite3 connection's own context manager only commits.
        with closing(self._open_readonly(source)) as src, closing(sqlite3.connect(self.store.path, timeout=30)) as dst:
            src.backup(dst)
        self._rotate()
        return safety

    @staticmethod
    def _open_readonly(path: Path) -> sqlite3.Connection:
        return sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)

    @classmethod
    def _verify(cls, path: Path) -> bool:
        try:
            with closing(cls._open_readonly(path)) as db:
                result = db.execute("PRAGMA quick_check").fetchone()
                tables = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='services'").fetchone()
        except sqlite3.Error:
            return False
        return bool(result and result[0] == "ok" and tables)

    def _rotate(self) -> None:
        for kind in ("backup", "pre-restore"):
            for stale in [item for item in self.list() if item.kind == kind][self.keep:]:
                (self.directory / stale.name).unlink(missing_ok=True)

    def _prune_legacy(self) -> list[str]:
        folder = self.store.path.parent
        legacy = sorted(
            (path for path in folder.iterdir() if path.is_file() and _LEGACY.match(path.name)),
            key=lambda path: path.stat().st_mtime,
            reverse=True,
        )
        removed: list[str] = []
        for path in legacy[self.legacy_keep:]:
            for candidate in (path, Path(f"{path}-wal"), Path(f"{path}-shm"), Path(f"{path}-journal")):
                if candidate.exists():
                    candidate.unlink()
            removed.append(path.name)
        return removed
