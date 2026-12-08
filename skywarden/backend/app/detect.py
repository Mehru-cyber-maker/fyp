"""Detectors. Pure functions over simulator state: no I/O, no clock, so they can be tested without the server.

Families (these are the columns of the detection-results table):
  rules   - fixed thresholds and sender checks, the baseline a flight stack already has
  twin    - inertial twin (GPS vs dead reckoning, CUSUM), commanded-state twin, configuration twin
  crypto  - signature and replay checks done where commands are received
  net     - network sensor: who sent it, which devices are on the Wi-Fi
  ml      - online statistical anomaly score (robust z-scores on link, twin residual, message rate)
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

from .sim import APPROVED_PARAMS, CFG, GCS_IP, GCS_SYSID, WATCHLIST, Sim, expected_modes

SEVERITIES = ("info", "low", "medium", "high", "critical")
ANOMALY_THRESHOLD = 0.62
WARMUP_TICKS = 300


@dataclass
class Finding:
    rule: str
    family: str
    category: str
    severity: str
    drone: str
    message: str
    evidence: dict = field(default_factory=dict)


class Baseline:
    """Welford running mean/std with a floor, so a quiet signal does not make tiny wobbles look huge."""

    def __init__(self, floor: float):
        self.n, self.mean, self.m2, self.floor = 0, 0.0, 0.0, floor

    def std(self) -> float:
        return max(math.sqrt(self.m2 / (self.n - 1)) if self.n > 1 else 0.0, self.floor)

    def z(self, x: float) -> float:
        return abs(x - self.mean) / self.std()

    def update(self, x: float) -> None:
        self.n += 1
        delta = x - self.mean
        self.mean += delta / self.n
        self.m2 += delta * (x - self.mean)


class Detectors:
    def __init__(self, sim: Sim):
        self.sim = sim
        self.latched: set[tuple] = set()
        self._clear_ticks: dict[tuple, int] = {}
        self._base: dict[str, dict[str, Baseline]] = {}
        self._over: dict[str, int] = {}
        self.scores: dict[str, float] = {}

    # ------------------------------------------------------------ latching
    def rearm(self, drone: str | None = None) -> None:
        self.latched = {k for k in self.latched if drone is not None and k[0] != drone}
        for d in (self.sim.drones if drone is None else [self.sim.by_id[drone]]):
            self._over[d.id] = 0

    def _fire(self, out: list[Finding], key: tuple, f: Finding) -> None:
        if key in self.latched:
            return
        self.latched.add(key)
        out.append(f)

    def _condition(self, out: list[Finding], drone: str, rule: str, active: bool, make) -> None:
        key = (drone, rule)
        if active:
            self._clear_ticks[key] = 0
            self._fire(out, key, make())
        elif key in self.latched:
            self._clear_ticks[key] = self._clear_ticks.get(key, 0) + 1
            if self._clear_ticks[key] >= 50:  # condition gone for 5 simulated seconds: re-arm
                self.latched.discard(key)

    # ------------------------------------------------------------ evaluation
    def evaluate(self, events: list[dict]) -> list[Finding]:
        out: list[Finding] = []
        sim = self.sim
        for d in sim.drones:
            self._drone_rules(out, d)
            self._anomaly(out, d)
        for ev in events:
            self._event_rules(out, ev)
        return out

    def _drone_rules(self, out: list[Finding], d) -> None:
        tw = d.twin
        self._condition(out, d.id, "R1", d.jump > CFG["jump_gate"], lambda: Finding(
            "R1", "rules", "gps", "critical", d.id,
            f"GPS position jumped {d.jump:.1f} m in 0.1 s, more than the {CFG['jump_gate']:.0f} m the motion sensors allow.",
            {"jump_m": round(d.jump, 1)}))
        self._condition(out, d.id, "T1", tw["S"] > CFG["h"], lambda: Finding(
            "T1", "twin", "gps", "critical", d.id,
            f"GPS and the inertial twin disagree by {tw['mag']:.1f} m and the gap keeps growing (score {tw['S']:.0f} > {CFG['h']:.0f}).",
            {"residual_m": round(tw["mag"], 2), "cusum": round(tw["S"], 1)}))
        self._condition(out, d.id, "L1", d.link["loss"] > 0.5 or d.link["rssi"] < -88, lambda: Finding(
            "L1", "rules", "jam", "high", d.id,
            f"Control link degraded: packet loss {d.link['loss'] * 100:.0f}%, RSSI {d.link['rssi']:.0f} dBm.",
            {"loss": round(d.link["loss"], 2), "rssi_dbm": round(d.link["rssi"], 1)}))
        self._condition(out, d.id, "F1", d.msg_rate > 500, lambda: Finding(
            "F1", "rules", "flood", "high", d.id,
            f"Message rate {d.msg_rate:.0f}/s against a normal ~50/s.", {"msg_rate": round(d.msg_rate)}))
        watched = [k for k in WATCHLIST if d.params[k] != APPROVED_PARAMS[k]]
        self._condition(out, d.id, "P1", bool(watched), lambda: Finding(
            "P1", "rules", "param", "high", d.id,
            f"Watch-listed parameter changed: {', '.join(f'{k}={d.params[k]}' for k in watched)}.", {"params": watched}))
        diffs = [k for k in APPROVED_PARAMS if d.params[k] != APPROVED_PARAMS[k]]
        self._condition(out, d.id, "T3", bool(diffs), lambda: Finding(
            "T3", "twin", "param", "medium", d.id,
            "Configuration differs from the approved baseline: " + ", ".join(f"{k} is {d.params[k]} (approved {APPROVED_PARAMS[k]})" for k in diffs) + ".",
            {"diffs": diffs}))
        diverged = d.mode not in expected_modes(d.gcs_mode) and not d.failsafe
        self._condition(out, d.id, "T2", diverged, lambda: Finding(
            "T2", "twin", d.last_forged or "cmd", "critical", d.id,
            f"Drone is in {d.mode}, but the ground station's command log says {d.gcs_mode}. No command the operator sent explains this.",
            {"mode": d.mode, "commanded": d.gcs_mode}))

    def _anomaly(self, out: list[Finding], d) -> None:
        feats = {"loss": (d.link["loss"], 0.02), "residual": (d.twin["mag"], 0.6),
                 "msg_rate": (d.msg_rate, 4.0), "nav_gap": (math.hypot(d.nav["x"] - d.gps["x"], d.nav["y"] - d.gps["y"]), 1.0)}
        base = self._base.setdefault(d.id, {k: Baseline(f) for k, (_, f) in feats.items()})
        n = base["loss"].n
        zs = {k: base[k].z(v) for k, (v, _) in feats.items()}
        zmax = max(zs.values())
        if n < WARMUP_TICKS:
            for k, (v, _) in feats.items():
                base[k].update(v)
            score = 0.0
        else:
            score = 1.0 - math.exp(-((zmax / 6.0) ** 2))
            if zmax < 3.0:  # only learn from ordinary behaviour, so an attack cannot teach the baseline to accept it
                for k, (v, _) in feats.items():
                    base[k].update(v)
        self.scores[d.id] = round(score, 3)
        self._over[d.id] = self._over.get(d.id, 0) + 1 if score > ANOMALY_THRESHOLD else 0
        top = max(zs, key=zs.get)
        self._condition(out, d.id, "A1", self._over[d.id] >= 5, lambda: Finding(
            "A1", "ml", "anomaly", "medium", d.id,
            f"Anomaly score {score:.2f} (limit {ANOMALY_THRESHOLD}); {top} is {zs[top]:.1f} standard deviations from this drone's own baseline.",
            {"score": round(score, 3), "feature": top, "z": round(zs[top], 1)}))

    def _event_rules(self, out: list[Finding], ev: dict) -> None:
        kind, drone = ev["kind"], ev.get("drone", "")
        if kind == "cmd_rx" and ev.get("reason") != "blocked_source":
            cat = ev.get("attack") or "cmd"
            src, cmd = ev["src_ip"], ev["cmd"]
            if ev["reason"] == "bad_signature":
                self._fire(out, (drone, "C1", src), Finding(
                    "C1", "crypto", cat, "critical", drone,
                    f"{cmd} from {src} rejected: the signature is missing or invalid, so the sender does not hold the ground-station key.",
                    {"src_ip": src, "sysid": ev["sysid"]}))
            if ev["reason"] in ("replay", "stale"):
                self._fire(out, (drone, "C2", src), Finding(
                    "C2", "crypto", "replay", "critical", drone,
                    f"{cmd} from {src} rejected: this signed command was already used or is too old ({ev['reason']}).",
                    {"src_ip": src, "reason": ev["reason"]}))
            if ev["sysid"] != GCS_SYSID and not ev.get("legit"):
                self._fire(out, (drone, "R2", src), Finding(
                    "R2", "rules", cat, "critical", drone,
                    f"{cmd} arrived from system ID {ev['sysid']}. Only the ground station (system ID {GCS_SYSID}) may send commands.",
                    {"sysid": ev["sysid"]}))
            dev = self.sim.devices.get(src)
            if not ev.get("legit") and src != GCS_IP and not (dev and dev["allowed"]):
                self._fire(out, (drone, "N2", src), Finding(
                    "N2", "net", cat, "critical", drone,
                    f"{cmd} came from {src} ({dev['label'] if dev else 'unknown device'}), not from the ground station at {GCS_IP}. "
                    f"It claimed system ID {ev['sysid']}; the address gives it away.",
                    {"src_ip": src, "claimed_sysid": ev["sysid"]}))
        elif kind == "device_join":
            self._fire(out, ("", "N1", ev["ip"]), Finding(
                "N1", "net", "device", "info", "fleet",
                f"New device \"{ev['label']}\" joined the lab Wi-Fi at {ev['ip']} (MAC {ev['mac']}). It is not on the allowlist.",
                {"ip": ev["ip"], "mac": ev["mac"]}))
        elif kind == "mesh_join_no_cert":
            self._fire(out, (drone, "G1", ev["sysid"]), Finding(
                "G1", "crypto", "rogue", "high", drone,
                f"Unknown aircraft (system ID {ev['sysid']}) asked to join the mesh without a fleet certificate.",
                {"sysid": ev["sysid"]}))
