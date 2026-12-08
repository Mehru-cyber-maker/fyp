"""Hash-chained audit log: every row commits to the one before it."""
from __future__ import annotations

import hashlib
import json
import time

from .db import Database

GENESIS = "0" * 64


def _canon(detail: dict) -> str:
    return json.dumps(detail, sort_keys=True, separators=(",", ":"), default=str)


def _digest(prev: str, ts: float, actor: str, role: str, action: str, detail: str) -> str:
    return hashlib.sha256(f"{prev}|{ts!r}|{actor}|{role}|{action}|{detail}".encode()).hexdigest()


class AuditLog:
    def __init__(self, db: Database):
        self.db = db

    def append(self, actor: str, role: str, action: str, detail: dict | None = None) -> dict:
        last = self.db.one("SELECT hash FROM audit ORDER BY id DESC LIMIT 1")
        prev = last["hash"] if last else GENESIS
        ts = round(time.time(), 3)
        d = _canon(detail or {})
        h = _digest(prev, ts, actor, role, action, d)
        rid = self.db.execute(
            "INSERT INTO audit(ts,actor,role,action,detail,prev_hash,hash) VALUES(?,?,?,?,?,?,?)",
            (ts, actor, role, action, d, prev, h),
        )
        return {"id": rid, "ts": ts, "actor": actor, "role": role, "action": action, "detail": json.loads(d), "prev_hash": prev, "hash": h}

    def recent(self, limit: int = 100) -> list[dict]:
        rows = self.db.query("SELECT * FROM audit ORDER BY id DESC LIMIT ?", (limit,))
        for r in rows:
            r["detail"] = json.loads(r["detail"])
        return rows

    def verify(self) -> dict:
        prev, n = GENESIS, 0
        for r in self.db.query("SELECT * FROM audit ORDER BY id ASC"):
            n += 1
            if r["prev_hash"] != prev or _digest(prev, r["ts"], r["actor"], r["role"], r["action"], r["detail"]) != r["hash"]:
                return {"ok": False, "checked": n, "broken_at": r["id"]}
            prev = r["hash"]
        return {"ok": True, "checked": n, "broken_at": None}
