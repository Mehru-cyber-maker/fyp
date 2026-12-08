"""Alert triage pipeline. Software roles, each a small deterministic worker:

  Sentinel  - the detectors; produce findings
  Analyst   - groups findings into an incident, scores confidence, maps to MITRE ATT&CK for ICS
  Responder - runs gateway-side actions on its own, and queues anything that moves an aircraft for approval
  Forensics - seals evidence with a SHA3-256 hash and writes the incident report
  Crypto    - signs approved commands and rotates keys (in gateway.py)

An optional language model only writes prose in the copilot; it never decides anything here.
"""
from __future__ import annotations

import hashlib
import json
import time

from .detect import SEVERITIES, Finding
from .mitre import CATEGORY_NAMES, technique
from .sim import APPROVED_PARAMS, ROGUE_IP, expected_modes

FAMILY_ORDER = ("rules", "twin", "crypto", "net", "ml")


def _worse(a: str, b: str) -> str:
    return a if SEVERITIES.index(a) >= SEVERITIES.index(b) else b


def confidence(families: set[str], severity: str) -> float:
    """Transparent rule: 0.60 for one detector family, +0.12 for each extra family that agrees, +0.04 if critical."""
    c = 0.60 + 0.12 * max(0, len(families) - 1) + (0.04 if severity == "critical" else 0.0)
    return round(min(0.99, c), 2)


class Pipeline:
    def __init__(self, engine):
        self.e = engine
        row = engine.db.one("SELECT id FROM incidents ORDER BY id DESC LIMIT 1")
        self.counter = int(row["id"].split("-")[1]) if row else 0
        self.open: dict[tuple[str, str], dict] = {}
        self.stats = {"alerts": 0, "false_positives": 0, "incidents": 0}

    # ------------------------------------------------------------ scoring of detector results
    def _credit(self, f: Finding) -> bool:
        sim = self.e.sim
        for at in reversed(sim.attacks):
            if at["t0"] > sim.t + 1e-9:
                continue
            same_drone = at["drone"] == f.drone
            match = (same_drone and f.category == at["cat"]) \
                or (same_drone and f.family == "ml" and (at["active"] or sim.t - at["t0"] < 60)) \
                or (f.rule == "N1" and at["from"] == ROGUE_IP and abs(sim.t - at["t0"]) < 0.5) \
                or (same_drone and at["cat"] == "replay" and f.category == "cmd" and f.family == "twin")
            if match:
                at["lat"].setdefault(f.family, round(sim.t - at["t0"], 1))
                return True
        return False

    # ------------------------------------------------------------ ingest
    def ingest(self, findings: list[Finding]) -> list[dict]:
        out = []
        for f in findings:
            credited = self._credit(f)
            fp = (not credited) and f.severity != "info"
            self.stats["alerts"] += 1
            self.stats["false_positives"] += int(fp)
            inc = None if f.severity == "info" else self._incident_for(f)
            alert = self._store_alert(f, inc["id"] if inc else None, fp)
            out.append(alert)
            self.e.log("sentinel", f"detect.{f.rule}", f"{f.drone} · {f.message}", "hot" if f.severity in ("critical", "high") else "warn")
            if inc and inc.pop("_new", False):
                self._analyse_and_respond(inc, f)
            elif inc:
                self._update(inc, f)
        if out:
            self.e.bump("alerts")
        return out

    def _store_alert(self, f: Finding, inc_id: str | None, fp: bool) -> dict:
        wall = time.time()
        tech = technique(f.category)
        aid = self.e.db.execute(
            "INSERT INTO alerts(sim_t,wall,drone,rule,family,category,severity,message,technique,incident_id,evidence) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (self.e.sim.t, wall, f.drone, f.rule, f.family, f.category, f.severity, f.message, tech, inc_id, json.dumps(f.evidence)))
        return {"id": aid, "sim_t": self.e.sim.t, "wall": wall, "drone": f.drone, "rule": f.rule, "family": f.family,
                "category": f.category, "severity": f.severity, "message": f.message, "technique": tech,
                "incident_id": inc_id, "false_positive": fp}

    # ------------------------------------------------------------ incidents
    def _incident_for(self, f: Finding) -> dict:
        cat = f.category
        if cat == "anomaly":  # attach to anything already open on this drone, else track on its own
            for (d, _), inc in self.open.items():
                if d == f.drone:
                    return inc
        key = (f.drone, cat)
        if key in self.open:
            return self.open[key]
        self.counter += 1
        now = time.time()
        inc = {"id": f"INC-{self.counter:04d}", "drone": f.drone, "category": cat, "status": "open", "confidence": 0.6,
               "severity": f.severity, "created_wall": now, "updated_wall": now, "summary": "", "technique": technique(cat),
               "proposal": None, "evidence_hash": None, "closed_by": None, "families": set(), "evidence": [], "_new": True}
        self.open[key] = inc
        self.stats["incidents"] += 1
        self.e.db.execute(
            "INSERT INTO incidents(id,drone,category,status,confidence,severity,created_wall,updated_wall,summary,technique) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (inc["id"], inc["drone"], cat, "open", 0.6, f.severity, now, now, "", inc["technique"]))
        return inc

    def _update(self, inc: dict, f: Finding) -> None:
        inc["families"].add(f.family)
        inc["evidence"].append({"rule": f.rule, "family": f.family, "message": f.message, "evidence": f.evidence})
        inc["severity"] = _worse(inc["severity"], f.severity)
        inc["confidence"] = confidence(inc["families"], inc["severity"])
        inc["updated_wall"] = time.time()
        self._save(inc)
        self.e.bump("incidents")

    def _save(self, inc: dict) -> None:
        self.e.db.execute(
            "UPDATE incidents SET status=?,confidence=?,severity=?,updated_wall=?,summary=?,proposal=?,evidence_hash=?,closed_by=? WHERE id=?",
            (inc["status"], inc["confidence"], inc["severity"], inc["updated_wall"], inc["summary"],
             json.dumps(inc["proposal"]) if inc["proposal"] else None, inc["evidence_hash"], inc["closed_by"], inc["id"]))

    def _analyse_and_respond(self, inc: dict, f: Finding) -> None:
        e = self.e
        inc["families"].add(f.family)
        inc["evidence"].append({"rule": f.rule, "family": f.family, "message": f.message, "evidence": f.evidence})
        inc["confidence"] = confidence(inc["families"], inc["severity"])
        name = CATEGORY_NAMES.get(inc["category"], inc["category"])
        inc["summary"] = f"{name} on {inc['drone']}"
        e.log("chief", "route", f"{inc['id']} {inc['summary']} → analyst, responder", "warn")
        e.log("analyst", "verdict", f"{inc['id']} {name} · confidence {inc['confidence']:.0%} · {inc['technique'] or 'no technique mapped'}", "hot")
        auto, proposal, note = self.plan(inc, f)
        for kind, params in auto:
            try:
                r = e.gateway.dispatch(inc["drone"] if kind != "BLOCK_SOURCE" else None, kind, params, requested_by="responder", incident_id=inc["id"])
                e.log("responder", f"auto.{kind.lower()}", f"{inc['id']} {kind} {params or ''} → {r['status']} (gateway-side, no aircraft movement)", "good")
            except Exception as exc:  # pragma: no cover - defensive
                e.log("responder", f"auto.{kind.lower()}", f"{inc['id']} {kind} failed: {exc}", "warn")
        if proposal:
            inc["proposal"] = {"commands": proposal, "reason": note}
            inc["status"] = "awaiting_approval"
            e.log("responder", "action.request", f"{inc['id']} {' + '.join(c['kind'] + str(c['params'] or '') for c in proposal)} · QUEUED for operator approval", "warn")
            e.notify(self.public(inc))
        elif auto:
            self.close(inc, "contained", "responder:auto")
            e.rearm_events(inc["drone"])
            return
        else:
            inc["status"] = "monitoring"
        inc["updated_wall"] = time.time()
        self._save(inc)
        e.bump("incidents")
        e.bump("queue")

    def plan(self, inc: dict, f: Finding):
        """Response policy. Returns (gateway-side actions, commands needing approval, reason)."""
        sim = self.e.sim
        d = sim.by_id.get(inc["drone"])
        cat = inc["category"]
        src = f.evidence.get("src_ip", ROGUE_IP)
        diverged = bool(d) and d.mode not in expected_modes(d.gcs_mode) and d.mode != "LANDED"
        if cat == "gps":
            return [], [{"kind": "NAV_INS", "params": {}, "drone": d.id}, {"kind": "SET_MODE", "params": {"mode": "RTL"}, "drone": d.id}], \
                "Stop trusting GPS (navigate on inertial sensors only), then return to base."
        if cat == "jam":
            return [("LINK_HOP", {})], [{"kind": "SET_MODE", "params": {"mode": "RTL"}, "drone": d.id}], \
                "Hop to the backup radio channel now; return to base while the primary link is degraded."
        if cat in ("cmd", "replay"):
            auto = [("BLOCK_SOURCE", {"ip": src})] if cat == "cmd" else [("ROTATE_KEY", {})]
            if diverged:
                return auto, [{"kind": "SET_MODE", "params": {"mode": "AUTO"}, "drone": d.id}], \
                    "A forged command changed the flight mode. Resume the planned mission."
            return auto, [], "Forged command was rejected before it reached the flight controller."
        if cat == "flood":
            return [("RATE_LIMIT", {})], [], "Cap this drone's inbound message rate at 100 per second."
        if cat == "param":
            if d and d.params != APPROVED_PARAMS:
                return [("BLOCK_SOURCE", {"ip": src})], [{"kind": "RESTORE_PARAMS", "params": {}, "drone": d.id}], \
                    "Safety parameters were changed. Restore the approved set."
            return [("BLOCK_SOURCE", {"ip": src})], [], "Parameter write was rejected; nothing to restore."
        if cat == "rogue":
            return [("BLOCK_SOURCE", {"ip": "rogue-drone"})], [], "Drop the unknown aircraft from the mesh and alert the airspace authority."
        return [], [], ""

    # ------------------------------------------------------------ decisions
    def queue(self) -> list[dict]:
        return [self.public(i) for i in self.open.values() if i["status"] == "awaiting_approval"]

    def find(self, incident_id: str) -> dict | None:
        return next((i for i in self.open.values() if i["id"] == incident_id), None)

    def seal(self, inc: dict) -> str:
        alerts = self.e.db.query("SELECT id,sim_t,drone,rule,family,category,severity,message FROM alerts WHERE incident_id=? ORDER BY id", (inc["id"],))
        cmds = self.e.db.query("SELECT id,drone,kind,params,approved_by,status,alg FROM commands WHERE incident_id=? ORDER BY created_wall", (inc["id"],))
        blob = json.dumps({"incident": inc["id"], "drone": inc["drone"], "category": inc["category"], "alerts": alerts, "commands": cmds},
                          sort_keys=True, separators=(",", ":"))
        return hashlib.sha3_256(blob.encode()).hexdigest()

    def close(self, inc: dict, status: str, by: str) -> None:
        inc["status"], inc["closed_by"] = status, by
        inc["evidence_hash"] = self.seal(inc)
        inc["updated_wall"] = time.time()
        self._save(inc)
        self.open.pop((inc["drone"], inc["category"]), None)
        self.e.log("forensics", "seal", f"{inc['id']} {status} · evidence sealed sha3-256 {inc['evidence_hash'][:16]}…", "good")
        self.e.bump("incidents")
        self.e.bump("queue")

    def close_for_drone(self, drone: str | None, status: str, by: str) -> int:
        n = 0
        for inc in [i for i in self.open.values() if drone is None or i["drone"] == drone]:
            self.close(inc, status, by)
            n += 1
        return n

    def public(self, inc: dict) -> dict:
        return {k: (sorted(v) if isinstance(v, set) else v) for k, v in inc.items() if not k.startswith("_") and k != "evidence"} | {
            "category_name": CATEGORY_NAMES.get(inc["category"], inc["category"]), "evidence": inc["evidence"][-6:]}
