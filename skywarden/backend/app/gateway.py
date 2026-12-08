"""Command gateway: the only legitimate path from the ground station to a drone.

Guardrail enforced here, not in the UI: any command that changes what an aircraft does needs a named human approver.
Gateway-side actions (key rotation, block-list, rate limit, radio channel hop) never move an aircraft, so the
responder may run them on its own; they are still written to the audit log.
"""
from __future__ import annotations

import asyncio
import json
import time

from . import crypto
from .audit import AuditLog
from .db import Database
from .sim import DRONE_BOUND, GCS_SYSID, Sim, canon

GATEWAY_SIDE = frozenset({"ROTATE_KEY", "BLOCK_SOURCE", "RATE_LIMIT", "LINK_HOP"})


class ApprovalRequired(PermissionError):
    pass


class Gateway:
    def __init__(self, sim: Sim, db: Database, audit: AuditLog, signer: crypto.Signer, pqc: bool):
        self.sim, self.db, self.audit, self.signer, self.pqc = sim, db, audit, signer, pqc
        self.identities: dict[str, crypto.DroneIdentity] = {}
        self.sessions: dict[str, tuple[crypto.Session, crypto.Session]] = {}
        sim.verify = lambda cmd, sig: crypto.verify_signature(signer.alg, signer.public_key, canon(cmd), sig)

    # ------------------------------------------------------------ sessions
    def setup_sessions(self) -> None:
        for d in self.sim.drones:
            self.identities[d.id] = crypto.DroneIdentity(self.pqc)
            self.sessions[d.id] = crypto.establish(self.identities[d.id], 1)

    def rotate_key(self, drone_id: str) -> dict:
        gen = self.sessions[drone_id][0].generation + 1
        self.sessions[drone_id] = crypto.establish(self.identities[drone_id], gen)
        return self.sessions[drone_id][0].public()

    def session_table(self) -> list[dict]:
        return [{"drone": d, **s[0].public()} for d, s in self.sessions.items()]

    # ------------------------------------------------------------ dispatch
    def _check(self, drone_id: str | None, kind: str, approved_by: str | None, requested_by: str) -> None:
        if kind not in DRONE_BOUND and kind not in GATEWAY_SIDE:
            raise ValueError(f"unknown command kind {kind!r}")
        if kind in DRONE_BOUND and not approved_by:
            self.audit.append(requested_by, "system", "command.denied", {"drone": drone_id, "kind": kind, "reason": "no human approval"})
            raise ApprovalRequired(f"{kind} changes aircraft behaviour and needs an operator's approval")
        if drone_id is not None and drone_id not in self.sim.by_id and kind != "BLOCK_SOURCE":
            raise ValueError(f"unknown drone {drone_id!r}")

    def _record(self, cmd_id: str, drone, kind, params, requested_by, approved_by, incident_id, status, alg, sig_len, result) -> None:
        self.db.execute(
            "INSERT OR REPLACE INTO commands(id,drone,kind,params,requested_by,approved_by,incident_id,status,alg,sig_len,result,created_wall) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (cmd_id, drone, kind, json.dumps(params, sort_keys=True), requested_by, approved_by, incident_id, status, alg, sig_len,
             json.dumps(result, default=str), time.time()))

    def prepare(self, drone_id: str, kind: str, params: dict | None, requested_by: str, approved_by: str | None) -> dict | None:
        self._check(drone_id, kind, approved_by, requested_by)
        if kind in DRONE_BOUND:
            return self.sim.make_command(self.sim.by_id[drone_id], kind, params or {}, GCS_SYSID)
        return None

    def finish(self, cmd: dict | None, sig: bytes | None, drone_id: str | None, kind: str, params: dict | None,
               requested_by: str, approved_by: str | None, incident_id: str | None) -> dict:
        params = params or {}
        actor = approved_by or requested_by
        if cmd is not None:  # aircraft-bound, signed
            res = self.sim.deliver(drone_id, cmd, sig)
            status = "delivered" if res["accepted"] else "rejected"
            self._record(cmd["id"], drone_id, kind, params, requested_by, approved_by, incident_id, status,
                         self.signer.alg, len(sig or b""), res)
            self.audit.append(actor, "operator", "command.sent", {"id": cmd["id"], "drone": drone_id, "kind": kind, "params": params,
                                                                  "alg": self.signer.alg, "result": res["reason"], "incident": incident_id})
            return {"id": cmd["id"], "status": status, "reason": res["reason"], "alg": self.signer.alg, "sig_bytes": len(sig or b"")}
        # gateway side
        cid = f"GW-{int(time.time() * 1000)}-{kind}"
        if kind == "ROTATE_KEY":
            result = self.rotate_key(drone_id)
        elif kind == "BLOCK_SOURCE":
            result = {"blocked": params.get("ip"), "new": self.sim.block_source(params.get("ip", ""))}
        elif kind == "RATE_LIMIT":
            self.sim.rate_limit(drone_id)
            result = {"rate_limit": 100}
        else:  # LINK_HOP
            self.sim.link_hop(drone_id)
            result = {"channel": "backup 5.8 GHz"}
        self._record(cid, drone_id, kind, params, requested_by, "policy:gateway-side", incident_id, "executed", None, 0, result)
        self.audit.append(requested_by, "system", "gateway.action", {"kind": kind, "drone": drone_id, "params": params, "result": result, "incident": incident_id})
        return {"id": cid, "status": "executed", "result": result}

    def dispatch(self, drone_id, kind, params=None, requested_by="system", approved_by=None, incident_id=None) -> dict:
        cmd = self.prepare(drone_id, kind, params, requested_by, approved_by)
        sig = self.signer.sign(canon(cmd)) if cmd else None
        return self.finish(cmd, sig, drone_id, kind, params, requested_by, approved_by, incident_id)

    async def dispatch_async(self, drone_id, kind, params=None, requested_by="system", approved_by=None, incident_id=None) -> dict:
        cmd = self.prepare(drone_id, kind, params, requested_by, approved_by)
        sig = await asyncio.to_thread(self.signer.sign, canon(cmd)) if cmd else None  # pure-Python ML-DSA takes ~0.1 s
        return self.finish(cmd, sig, drone_id, kind, params, requested_by, approved_by, incident_id)
