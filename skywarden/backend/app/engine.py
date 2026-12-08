"""Runtime: owns the simulator, detectors, gateway and pipeline, and drives them on a clock."""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import random
import time
from collections import deque

from . import crypto
from .audit import AuditLog
from .config import Settings
from .db import Database
from .detect import Detectors
from .gateway import Gateway
from .mitre import CATEGORY_NAMES
from .pipeline import Pipeline
from .sim import DRONE_BOUND, DT, NFZ, Sim

AUTO_KINDS = ("gps_drift", "jam", "flood", "cmd_inject", "replay", "param_tamper")


class Engine:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.db = Database(settings.db_path)
        self.audit = AuditLog(self.db)
        self.sim = Sim(settings.fleet_size, settings.seed)
        self.signer = crypto.Signer(settings.pqc)
        self.gateway = Gateway(self.sim, self.db, self.audit, self.signer, settings.pqc)
        self.detectors = Detectors(self.sim)
        self.pipeline = Pipeline(self)
        self.speed = settings.speed if settings.speed in (1, 4, 10) else 1
        self.show_truth = settings.demo
        self.auto_redteam = settings.auto_redteam
        self.logbuf: deque = deque(maxlen=400)
        self.log_seq = 0
        self.versions = {"alerts": 0, "incidents": 0, "queue": 0, "settings": 0}
        self.subscribers: set[asyncio.Queue] = set()
        self._task: asyncio.Task | None = None
        self._pending_alerts: list[dict] = []
        self._last_sent_log = 0
        self._rt_rng = random.Random(settings.seed + 1)
        self._rt_next = 900  # first automatic red-team strike after 90 simulated seconds
        self.ticks = 0
        self._outbox: list[dict] = []
        self.running = False

    # ------------------------------------------------------------ setup
    def prepare(self) -> None:
        self.gateway.setup_sessions()
        for d in self.sim.drones:  # signed mission load, so there is a real command for replay tests to capture
            self.gateway.dispatch(d.id, "SET_MODE", {"mode": "AUTO"}, requested_by="system", approved_by="system:mission-load")
        c = crypto.capabilities(self.settings.pqc)
        self.log("crypto", "boot", f"{len(self.sim.drones)} sessions up · kem {c['kem']} · signatures {c['sig']}", "good")
        self.audit.append("system", "system", "engine.start", {"fleet": len(self.sim.drones), **c})

    # ------------------------------------------------------------ small helpers
    def log(self, role: str, tool: str, detail: str, level: str = "") -> None:
        self.log_seq += 1
        self.logbuf.append({"seq": self.log_seq, "t": round(self.sim.t, 1), "wall": round(time.time(), 2), "role": role,
                            "tool": tool, "detail": detail, "level": level})

    def notify(self, incident: dict) -> None:
        """Queue a webhook (sent by the run loop) telling the web app an incident needs a human."""
        if self.settings.webhook_url and len(self._outbox) < 50:
            self._outbox.append({"event": "incident.awaiting_approval", "incident": {k: incident[k] for k in
                                 ("id", "drone", "category", "category_name", "severity", "confidence", "summary", "technique")}})

    async def _flush_outbox(self) -> None:
        import httpx
        batch, self._outbox = self._outbox, []
        for item in batch:
            body = json.dumps(item).encode()
            sig = hmac.new((self.settings.webhook_secret or "").encode(), body, hashlib.sha256).hexdigest()
            try:
                async with httpx.AsyncClient(timeout=8) as c:
                    await c.post(self.settings.webhook_url, content=body, headers={"content-type": "application/json", "x-sw-signature": sig})
            except Exception as exc:  # never let a notification failure stop the simulation
                self.log("system", "webhook.fail", type(exc).__name__, "warn")

    def bump(self, name: str) -> None:
        self.versions[name] = self.versions.get(name, 0) + 1

    def rearm_events(self, drone: str) -> None:
        self.detectors.latched = {k for k in self.detectors.latched if not (len(k) == 3 and k[0] == drone)}

    # ------------------------------------------------------------ stepping
    def advance(self, seconds: float) -> None:
        for _ in range(int(round(seconds / DT))):
            self._step()

    def _step(self) -> None:
        self.sim.step()
        findings = self.detectors.evaluate(self.sim.drain())
        if findings:
            self._pending_alerts.extend(self.pipeline.ingest(findings))
        if self.auto_redteam and int(self.sim.t * 10) >= self._rt_next:
            self._rt_next = int(self.sim.t * 10) + 600
            if len(self.pipeline.queue()) < 3:
                self.launch_attack(self._rt_rng.choice(AUTO_KINDS), self._rt_rng.choice(self.sim.drones).id, {}, "redteam:auto")

    # ------------------------------------------------------------ lab actions
    def launch_attack(self, kind: str, drone: str, opts: dict, actor: str) -> dict | None:
        at = self.sim.launch(kind, drone, opts)
        if at is None:
            return None
        self.log("redteam", f"inject.{kind}", f"SIMULATION ONLY · target {drone} · {at['label']}", "hot")
        self.audit.append(actor, "operator", "lab.attack", {"kind": kind, "drone": drone, "opts": opts, "label": at["label"]})
        return at

    def clear_attacks(self, drone: str | None, actor: str) -> dict:
        n = self.sim.clear_attacks(drone)
        self.detectors.rearm(drone)
        closed = self.pipeline.close_for_drone(drone, "closed", actor)
        self.audit.append(actor, "operator", "lab.clear", {"drone": drone, "attacks": n, "incidents_closed": closed})
        self.log("redteam", "stop", f"attacks cleared on {drone or 'all drones'}", "good")
        return {"attacks_cleared": n, "incidents_closed": closed}

    def reset_drone(self, drone: str, actor: str) -> None:
        self.sim.reset_drone(drone)
        self.sim.clear_attacks(drone)
        self.detectors.rearm(drone)
        self.detectors._base.pop(drone, None)
        self.pipeline.close_for_drone(drone, "closed", actor)
        self.audit.append(actor, "operator", "lab.reset_drone", {"drone": drone})

    def update_settings(self, patch: dict, actor: str) -> dict:
        if "signing_enforced" in patch:
            self.sim.signing_enforced = bool(patch["signing_enforced"])
        if "replay_guard" in patch:
            self.sim.replay_guard = bool(patch["replay_guard"])
        if "speed" in patch and patch["speed"] in (1, 4, 10):
            self.speed = patch["speed"]
        if "auto_redteam" in patch:
            self.auto_redteam = bool(patch["auto_redteam"])
        if "show_truth" in patch:
            self.show_truth = bool(patch["show_truth"]) and self.settings.demo
        self.bump("settings")
        self.audit.append(actor, "operator", "settings.update", patch)
        return self.settings_view()

    def settings_view(self) -> dict:
        return {"signing_enforced": self.sim.signing_enforced, "replay_guard": self.sim.replay_guard, "speed": self.speed,
                "auto_redteam": self.auto_redteam, "show_truth": self.show_truth, "demo": self.settings.demo,
                "fleet_size": len(self.sim.drones)}

    # ------------------------------------------------------------ approvals
    async def decide(self, incident_id: str, approve: bool, user: dict) -> dict:
        inc = self.pipeline.find(incident_id)
        if inc is None or inc["status"] != "awaiting_approval":
            raise LookupError("incident is not waiting for approval")
        who = user["email"]
        if not approve:
            self.pipeline.close(inc, "declined", who)
            self.audit.append(who, user["role"], "incident.deny", {"incident": incident_id, "proposal": inc["proposal"]})
            self.log("responder", "action.declined", f"{incident_id} declined by {who}; drone stays under watch", "warn")
            return {"incident": incident_id, "status": "declined", "results": []}
        self.audit.append(who, user["role"], "incident.approve", {"incident": incident_id, "proposal": inc["proposal"]})
        results = []
        for c in inc["proposal"]["commands"]:
            self.log("crypto", "cmd.sign", f"{incident_id} {c['kind']} {c['params'] or ''} · {self.signer.alg} · approved by {who}", "good")
            r = await self.gateway.dispatch_async(c["drone"], c["kind"], c["params"], requested_by="responder", approved_by=who, incident_id=incident_id)
            results.append(r)
            self.log("responder", "cmd.send", f"{c['drone']} {c['kind']} → {r['status']} ({r.get('reason', '')})", "good" if r["status"] == "delivered" else "warn")
        ok = all(r["status"] == "delivered" for r in results)
        self.pipeline.close(inc, "contained" if ok else "action_failed", who)
        self.rearm_events(inc["drone"])
        return {"incident": incident_id, "status": inc["status"], "results": results}

    # ------------------------------------------------------------ views
    def kpis(self) -> dict:
        row = self.db.one(
            "SELECT COUNT(*) AS n FROM commands WHERE kind IN (%s) AND (approved_by IS NULL OR approved_by='')" % ",".join("?" * len(DRONE_BOUND)),
            tuple(DRONE_BOUND))
        lats = [v for a in self.sim.attacks for v in a["lat"].values()]
        detected = sum(1 for a in self.sim.attacks if a["lat"])
        c = self.db.one("SELECT COUNT(*) AS n FROM incidents WHERE status IN ('contained','declined','closed')")
        return {"incidents_total": self.pipeline.stats["incidents"], "incidents_resolved": c["n"], "alerts": self.pipeline.stats["alerts"],
                "false_positives": self.pipeline.stats["false_positives"], "awaiting_approval": len(self.pipeline.queue()),
                "attacks_launched": len(self.sim.attacks), "attacks_detected": detected,
                "mean_time_to_detect_s": round(sum(lats) / len(lats), 1) if lats else None,
                "commands_without_approval": row["n"], "sim_time": round(self.sim.t, 1)}

    def results(self) -> list[dict]:
        fams = ("rules", "twin", "crypto", "net", "ml")
        return [{"id": a["id"], "attack": a["label"], "category": a["cat"], "category_name": CATEGORY_NAMES[a["cat"]], "drone": a["drone"],
                 "from": a["from"], "launched_t": a["t0"], "latency": {f: a["lat"].get(f) for f in fams}} for a in self.sim.attacks]

    def drone_views(self) -> list[dict]:
        out = self.sim.snapshot(self.show_truth)["drones"]
        for v in out:
            v["anomaly"] = self.detectors.scores.get(v["id"], 0.0)
            s = self.gateway.sessions.get(v["id"])
            v["session"] = {"alg": s[0].alg, "gen": s[0].generation} if s else None
            attack = next((a for a in self.sim.attacks if a["drone"] == v["id"] and a["active"]), None)
            inc = next((i for i in self.pipeline.open.values() if i["drone"] == v["id"]), None)
            v["status"] = "attack" if (attack or inc) else ("rtl" if v["mode"] in ("RTL", "LAND", "LANDED") else "ok")
        return out

    def state(self) -> dict:
        snap = self.sim.snapshot(self.show_truth)
        return {"t": snap["t"], "drones": self.drone_views(), "rogue": snap["rogue"], "nfz": NFZ, "sector": snap["sector"],
                "home": snap["home"], "kpis": self.kpis(), "queue": self.pipeline.queue(), "settings": self.settings_view(),
                "versions": dict(self.versions), "log": list(self.logbuf)[-80:], "crypto": crypto.capabilities(self.settings.pqc)}

    def tick_payload(self) -> dict:
        new_log = [x for x in self.logbuf if x["seq"] > self._last_sent_log]
        if new_log:
            self._last_sent_log = new_log[-1]["seq"]
        alerts, self._pending_alerts = self._pending_alerts, []
        snap = self.sim.snapshot(self.show_truth)
        return {"type": "tick", "t": snap["t"], "drones": self.drone_views(), "rogue": snap["rogue"], "log": new_log, "alerts": alerts,
                "versions": dict(self.versions), "kpis": self.kpis()}

    # ------------------------------------------------------------ loop
    async def run(self) -> None:
        self.running = True
        n = 0
        while self.running:
            started = time.perf_counter()
            for _ in range(self.speed):
                self._step()
            n += 1
            if self._outbox and self.settings.webhook_url:
                asyncio.get_running_loop().create_task(self._flush_outbox())
            if n % 2 == 0 and self.subscribers:
                payload = json.dumps(self.tick_payload())
                for q in list(self.subscribers):
                    if q.full():
                        q.get_nowait()
                    q.put_nowait(payload)
            elif n % 2 == 0:
                self._pending_alerts.clear()
                self._last_sent_log = self.log_seq
            await asyncio.sleep(max(0.0, DT - (time.perf_counter() - started)))

    def start(self) -> None:
        if self._task is None:
            self._task = asyncio.get_running_loop().create_task(self.run())

    async def stop(self) -> None:
        self.running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except (asyncio.CancelledError, Exception):
                pass
        self.db.close()
