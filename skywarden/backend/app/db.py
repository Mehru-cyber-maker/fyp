"""Tiny SQLite wrapper. All access is serialised by one lock."""
from __future__ import annotations

import sqlite3
import threading
from pathlib import Path
from typing import Any, Iterable

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  pw_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','operator','analyst')),
  totp_secret TEXT,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS alerts(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sim_t REAL NOT NULL, wall REAL NOT NULL,
  drone TEXT NOT NULL, rule TEXT NOT NULL, family TEXT NOT NULL, category TEXT NOT NULL,
  severity TEXT NOT NULL, message TEXT NOT NULL, technique TEXT,
  incident_id TEXT, evidence TEXT
);
CREATE TABLE IF NOT EXISTS incidents(
  id TEXT PRIMARY KEY,
  drone TEXT NOT NULL, category TEXT NOT NULL, status TEXT NOT NULL,
  confidence REAL NOT NULL, severity TEXT NOT NULL,
  created_wall REAL NOT NULL, updated_wall REAL NOT NULL,
  summary TEXT NOT NULL, technique TEXT, proposal TEXT, evidence_hash TEXT, closed_by TEXT
);
CREATE TABLE IF NOT EXISTS commands(
  id TEXT PRIMARY KEY,
  drone TEXT, kind TEXT NOT NULL, params TEXT NOT NULL,
  requested_by TEXT NOT NULL, approved_by TEXT, incident_id TEXT,
  status TEXT NOT NULL, alg TEXT, sig_len INTEGER, result TEXT, created_wall REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts REAL NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL, action TEXT NOT NULL,
  detail TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL
);
"""


class Database:
    def __init__(self, path: Path | str):
        self._conn = sqlite3.connect(str(path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._lock = threading.RLock()
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.executescript(SCHEMA)
            self._conn.commit()

    def execute(self, sql: str, params: Iterable[Any] = ()) -> int:
        with self._lock:
            cur = self._conn.execute(sql, tuple(params))
            self._conn.commit()
            return cur.lastrowid or 0

    def query(self, sql: str, params: Iterable[Any] = ()) -> list[dict]:
        with self._lock:
            return [dict(r) for r in self._conn.execute(sql, tuple(params)).fetchall()]

    def one(self, sql: str, params: Iterable[Any] = ()) -> dict | None:
        rows = self.query(sql, params)
        return rows[0] if rows else None

    def close(self) -> None:
        with self._lock:
            self._conn.close()
