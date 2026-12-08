"""Pure fleet simulator (no asyncio, no I/O). Coordinates are metres: x east, y north, z up, home near the south-west corner.

Physics follows the TwinGuard prototype: the autopilot steers on a GPS+inertial navigation estimate, so a spoofed GPS
really drags the simulated drone off its route, while an independent "inertial twin" keeps a separate estimate.
Every attack in this module only changes state inside this process. Nothing is ever transmitted on a network.
"""
from __future__ import annotations

import hashlib
import json
import math
import random
from collections import deque
from typing import Callable

DT = 0.1
GCS_SYSID, GCS_IP = 255, "192.168.4.1"
BRIDGE_IP = "192.168.4.2"
ROGUE_SYSID, ROGUE_IP, ROGUE_MAC = 66, "192.168.4.66", "02:1a:7f:33:9c:66"
ROGUE_DRONE_SYSID = 251
HOME = (-620.0, -400.0)
SECTOR = (-720.0, -520.0, 720.0, 520.0)  # xmin, ymin, xmax, ymax
NFZ = [{"id": "NFZ-1", "x": 600.0, "y": 330.0, "r": 80.0}]
APPROVED_PARAMS = {"FENCE_ENABLE": 1, "FENCE_RADIUS": 900, "FS_GCS_ENABLE": 1, "RTL_ALT": 40, "ARMING_CHECK": 1}
WATCHLIST = ("FENCE_ENABLE", "ARMING_CHECK")
TAMPER_VALUES = {"FENCE_ENABLE": 0, "FENCE_RADIUS": 9000}
DRONE_BOUND = frozenset({"SET_MODE", "PARAM_SET", "NAV_INS", "RESTORE_PARAMS"})  # change what the aircraft does
MODES = ("AUTO", "RTL", "LAND", "HOLD")
CFG = dict(gps_noise=0.7, ins_noise=0.12, nav_tau=2.0, twin_tau=60.0, ema=0.05, k=1.5, h=30.0, jump_gate=10.0,
           speed=8.0, alt=40.0, max_cmd_age=30.0, failsafe_s=10.0)
ATTACK_CATEGORY = {"gps_drift": "gps", "gps_jump": "gps", "jam": "jam", "flood": "flood", "cmd_inject": "cmd",
                   "replay": "replay", "param_tamper": "param", "rogue_drone": "rogue"}


def canon(cmd: dict) -> bytes:
    """Bytes that are signed: a stable encoding of the command without its signature."""
    return json.dumps({k: cmd[k] for k in sorted(cmd) if k != "sig"}, sort_keys=True, separators=(",", ":")).encode()


def expected_modes(gcs_mode: str) -> tuple[str, ...]:
    if gcs_mode == "AUTO":
        return ("AUTO",)
    if gcs_mode == "RTL":
        return ("RTL", "LAND", "LANDED")
    if gcs_mode == "HOLD":
        return ("HOLD",)
    return ("LAND", "LANDED")


class Drone:
    def __init__(self, idx: int, n: int, rng: random.Random):
        self.idx = idx
        self.id = f"UAV-{idx:02d}"
        self.sysid = idx
        col, row = (idx - 1) % 4, (idx - 1) // 4
        cx, cy = -420.0 + col * 280.0, -120.0 + row * 260.0
        hw, hh = 90.0, 70.0
        self.waypoints = [(cx - hw, cy - hh), (cx + hw, cy - hh), (cx + hw, cy + hh), (cx - hw, cy + hh)]
        self.wp = (idx - 1) % 4
        x, y = self.waypoints[self.wp]
        self.truth = {"x": x, "y": y, "z": CFG["alt"], "vx": 0.0, "vy": 0.0, "vz": 0.0}
        self.gust = [0.0, 0.0]
        self.nav = {"x": x, "y": y}
        self.gps = {"x": x, "y": y}
        self.prev_gps = {"x": x, "y": y}
        self.ins = {"vx": 0.0, "vy": 0.0}
        self.twin = {"x": x, "y": y, "rx": 0.0, "ry": 0.0, "mag": 0.0, "S": 0.0}
        self.mode, self.gcs_mode, self.armed = "AUTO", "AUTO", True
        self.nav_mode = "GPS_INS"
        self.land_at = {"x": x, "y": y}
        self.battery = 100.0 - rng.random() * 15
        self.params = dict(APPROVED_PARAMS)
        self.spoof = {"x": 0.0, "y": 0.0, "rate": 0.0, "dir": 0.0}
        self.jam = self.flood = self.rate_limited = self.link_hop = False
        self.failsafe = False
        self.loss_time = 0.0
        self.link = {"loss": 0.01, "rssi": -60.0}
        self.msg_rate = 50.0
        self.jump = 0.0
        self.heading = 0.0
        self.speed = 0.0
        self.seq = 0
        self.seen_nonces: set[str] = set()
        self.last_forged: str | None = None
        self.capture: dict | None = None  # last legitimate command, as an eavesdropper would have recorded it

    # ----------------------------------------------------------- one tick
    def step(self, sim: "Sim") -> None:
        g = sim.rng.gauss
        T = self.truth
        vcx = vcy = vcz = 0.0
        if self.mode in ("AUTO", "RTL"):
            tx, ty = self.waypoints[self.wp] if self.mode == "AUTO" else HOME
            dx, dy = tx - self.nav["x"], ty - self.nav["y"]
            d = math.hypot(dx, dy)
            if self.mode == "AUTO" and d < 4:
                self.wp = (self.wp + 1) % len(self.waypoints)
            if self.mode == "RTL" and d < 3:
                self.mode, self.land_at = "LAND", {"x": self.nav["x"], "y": self.nav["y"]}
            sp = min(CFG["speed"], d * 0.6)
            if d > 0.01:
                vcx, vcy = dx / d * sp, dy / d * sp
            vcz = max(-2.0, min(2.0, (CFG["alt"] - T["z"]) * 0.5))
        elif self.mode == "HOLD":
            vcz = max(-2.0, min(2.0, (CFG["alt"] - T["z"]) * 0.5))
        elif self.mode == "LAND":
            vcx = max(-3.0, min(3.0, (self.land_at["x"] - self.nav["x"]) * 0.5))
            vcy = max(-3.0, min(3.0, (self.land_at["y"] - self.nav["y"]) * 0.5))
            vcz = -1.5

        sq = math.sqrt(DT)
        for i in (0, 1):
            self.gust[i] += -self.gust[i] * DT / 3 + g(0, 1) * 0.25 * sq
        if self.mode == "LANDED":
            T["vx"] = T["vy"] = T["vz"] = 0.0
            self.gust = [0.0, 0.0]
        else:
            T["vx"] += (vcx - T["vx"]) * (DT / 0.8)
            T["vy"] += (vcy - T["vy"]) * (DT / 0.8)
            T["vz"] += (vcz - T["vz"]) * (DT / 0.5)
        gvx, gvy = T["vx"] + self.gust[0], T["vy"] + self.gust[1]
        T["x"] += gvx * DT
        T["y"] += gvy * DT
        T["z"] = max(0.0, T["z"] + T["vz"] * DT)
        if self.mode == "LAND" and T["z"] <= 0.05:
            self.mode, self.armed, T["z"] = "LANDED", False, 0.0

        sp_ = self.spoof
        if sp_["rate"] > 0:
            sp_["x"] += math.cos(sp_["dir"]) * sp_["rate"] * DT
            sp_["y"] += math.sin(sp_["dir"]) * sp_["rate"] * DT
        self.prev_gps = dict(self.gps)
        self.gps = {"x": T["x"] + g(0, CFG["gps_noise"]) + sp_["x"], "y": T["y"] + g(0, CFG["gps_noise"]) + sp_["y"]}
        self.ins = {"vx": gvx + g(0, CFG["ins_noise"]), "vy": gvy + g(0, CFG["ins_noise"])}
        self.speed = math.hypot(gvx, gvy)
        if self.speed > 0.5:
            self.heading = math.atan2(gvy, gvx)

        self.nav["x"] += self.ins["vx"] * DT
        self.nav["y"] += self.ins["vy"] * DT
        if self.nav_mode == "GPS_INS":
            self.nav["x"] += (self.gps["x"] - self.nav["x"]) * (DT / CFG["nav_tau"])
            self.nav["y"] += (self.gps["y"] - self.nav["y"]) * (DT / CFG["nav_tau"])
        if self.armed:
            self.battery = max(20.0, self.battery - 0.0015)

        tw = self.twin
        tw["x"] += self.ins["vx"] * DT + (self.gps["x"] - tw["x"]) * (DT / CFG["twin_tau"])
        tw["y"] += self.ins["vy"] * DT + (self.gps["y"] - tw["y"]) * (DT / CFG["twin_tau"])
        tw["rx"] += ((self.gps["x"] - tw["x"]) - tw["rx"]) * CFG["ema"]
        tw["ry"] += ((self.gps["y"] - tw["y"]) - tw["ry"]) * CFG["ema"]
        tw["mag"] = math.hypot(tw["rx"], tw["ry"])
        tw["S"] = max(0.0, tw["S"] + tw["mag"] - CFG["k"])
        self.jump = math.hypot((self.gps["x"] - self.prev_gps["x"]) - self.ins["vx"] * DT,
                               (self.gps["y"] - self.prev_gps["y"]) - self.ins["vy"] * DT)

        dist_home = math.hypot(T["x"] - HOME[0], T["y"] - HOME[1])
        if self.jam:
            loss, rssi = (0.12, -74.0) if self.link_hop else (0.78, -94.0)
            self.link = {"loss": max(0.0, min(1.0, loss + g(0, 0.04))), "rssi": rssi + g(0, 1.0)}
        else:
            self.link = {"loss": max(0.0, 0.01 + abs(g(0, 0.006))), "rssi": -58.0 - 0.012 * dist_home + g(0, 1.5)}
        if self.link["loss"] > 0.5:
            self.loss_time += DT
        else:
            self.loss_time = max(0.0, self.loss_time - 2 * DT)
        if (self.loss_time > CFG["failsafe_s"] and self.params["FS_GCS_ENABLE"] == 1 and not self.failsafe
                and self.mode in ("AUTO", "HOLD")):
            self.failsafe, self.mode = True, "RTL"
            sim.event("failsafe", self.id, reason="control link lost", mode="RTL")
        if self.failsafe and self.link["loss"] < 0.5 and self.loss_time == 0.0:
            self.failsafe = False
        if self.flood:
            self.msg_rate = 100.0 if self.rate_limited else 4800.0 + g(0, 60)
        else:
            self.msg_rate = 50.0 + g(0, 2.0)

    # ----------------------------------------------------------- commands
    def handle_command(self, sim: "Sim", cmd: dict, sig: bytes | None, src_ip: str, legit: bool, attack: str | None = None) -> dict:
        ev = {"kind": "cmd_rx", "drone": self.id, "sysid": cmd["sysid"], "src_ip": src_ip, "cmd": cmd["kind"],
              "params": cmd.get("params", {}), "attack": attack, "legit": legit, "accepted": False, "reason": "", "signed_ok": False}
        if src_ip in sim.blocked_ips:
            ev["reason"] = "blocked_source"
            sim.packet(f"{src_ip} → drone {self.id} {cmd['kind']} · dropped by gateway block-list", True)
            sim.event(**ev)
            return ev
        ev["signed_ok"] = bool(sim.verify(cmd, sig))
        if sim.signing_enforced and not ev["signed_ok"]:
            ev["reason"] = "bad_signature"
        elif sim.replay_guard and cmd["nonce"] in self.seen_nonces:
            ev["reason"] = "replay"
        elif sim.replay_guard and sim.t - cmd["ts"] > CFG["max_cmd_age"]:
            ev["reason"] = "stale"
        else:
            ev["accepted"], ev["reason"] = True, "ok"
            self.seen_nonces.add(cmd["nonce"])
            self.apply(sim, cmd, legit, attack)
        sim.packet(f"{src_ip} → drone {self.id} {cmd['kind']} sysid {cmd['sysid']} · "
                   f"{'signed ✓' if ev['signed_ok'] else 'unsigned/invalid'} · {'accepted' if ev['accepted'] else 'rejected: ' + ev['reason']}",
                   not legit)
        sim.event(**ev)
        return ev

    def apply(self, sim: "Sim", cmd: dict, legit: bool, attack: str | None) -> None:
        kind, p = cmd["kind"], cmd.get("params", {})
        if kind == "SET_MODE" and p.get("mode") in MODES and self.mode != "LANDED":
            self.mode = p["mode"]
            if self.mode == "LAND":
                self.land_at = {"x": self.nav["x"], "y": self.nav["y"]}
            if legit:
                self.gcs_mode = self.mode
                self.failsafe = False
        elif kind == "PARAM_SET" and p.get("name") in self.params:
            self.params[p["name"]] = p.get("value")
        elif kind == "NAV_INS":
            self.nav_mode = "INS_ONLY"
        elif kind == "RESTORE_PARAMS":
            self.params = dict(APPROVED_PARAMS)
        if not legit:
            self.last_forged = attack or "cmd"

    # ----------------------------------------------------------- views
    def view(self, truth: bool) -> dict:
        d = {"id": self.id, "sysid": self.sysid, "x": round(self.gps["x"], 1), "y": round(self.gps["y"], 1),
             "z": round(self.truth["z"], 1), "heading": round(self.heading, 3), "speed": round(self.speed, 1),
             "battery": round(self.battery, 1), "mode": self.mode, "gcs_mode": self.gcs_mode, "armed": self.armed,
             "nav_mode": self.nav_mode, "failsafe": self.failsafe,
             "twin_x": round(self.twin["x"], 1), "twin_y": round(self.twin["y"], 1),
             "residual": round(self.twin["mag"], 2), "cusum": round(self.twin["S"], 1),
             "loss": round(self.link["loss"], 3), "rssi": round(self.link["rssi"], 1), "msg_rate": round(self.msg_rate),
             "params_ok": self.params == APPROVED_PARAMS, "wp": self.wp,
             "path": [[round(a, 1), round(b, 1)] for a, b in self.waypoints]}
        if truth:
            d["true_x"], d["true_y"] = round(self.truth["x"], 1), round(self.truth["y"], 1)
        return d


class Sim:
    def __init__(self, n: int = 8, seed: int = 7):
        self.rng = random.Random(seed)
        self.t = 0.0
        self.drones = [Drone(i + 1, n, self.rng) for i in range(n)]
        self.by_id = {d.id: d for d in self.drones}
        self.events: list[dict] = []
        self.attacks: list[dict] = []
        self.blocked_ips: set[str] = set()
        self.signing_enforced = True
        self.replay_guard = True
        self.rogue: dict | None = None
        self.verify: Callable[[dict, bytes | None], bool] = lambda cmd, sig: False
        self.devices = {
            GCS_IP: {"ip": GCS_IP, "mac": "3c:22:fb:10:4e:01", "label": "Ground station laptop", "allowed": True, "online": True},
            BRIDGE_IP: {"ip": BRIDGE_IP, "mac": "84:f3:eb:6a:19:c2", "label": "Drone telemetry bridge", "allowed": True, "online": True},
        }
        self.packets: deque = deque(maxlen=80)
        self.nonce_counter = 0

    # ----------------------------------------------------------- bookkeeping
    def event(self, kind: str, drone: str = "", **data) -> None:
        self.events.append({"kind": kind, "drone": drone, "t": round(self.t, 1), **data})

    def packet(self, text: str, flag: bool = False) -> None:
        self.packets.append({"t": round(self.t, 1), "text": text, "flag": flag})

    def drain(self) -> list[dict]:
        out, self.events = self.events, []
        return out

    def new_nonce(self) -> str:
        self.nonce_counter += 1
        return hashlib.sha256(f"{self.rng.random()}|{self.nonce_counter}".encode()).hexdigest()[:16]

    def make_command(self, drone: Drone, kind: str, params: dict | None = None, sysid: int = GCS_SYSID) -> dict:
        drone.seq += 1
        return {"id": f"{drone.id}-{drone.seq}", "drone": drone.id, "kind": kind, "params": params or {}, "sysid": sysid,
                "seq": drone.seq, "nonce": self.new_nonce(), "ts": round(self.t, 1)}

    def add_device(self, ip: str, mac: str, label: str) -> None:
        if ip not in self.devices:
            self.devices[ip] = {"ip": ip, "mac": mac, "label": label, "allowed": False, "online": True}
            self.packet(f"DHCP lease {ip} → {mac} · {label}", False)
            self.event("device_join", ip=ip, mac=mac, label=label)

    # ----------------------------------------------------------- stepping
    def step(self) -> None:
        for d in self.drones:
            d.step(self)
        if self.rogue:
            self._move_rogue()
        self.t = round(self.t + DT, 1)

    def _move_rogue(self) -> None:
        r = self.rogue
        cx = sum(d.truth["x"] for d in self.drones) / len(self.drones)
        cy = sum(d.truth["y"] for d in self.drones) / len(self.drones)
        dx, dy = cx - r["x"], cy - r["y"]
        dist = math.hypot(dx, dy) or 1.0
        step = min(6.0 * DT, dist)
        r["x"] += dx / dist * step
        r["y"] += dy / dist * step

    # ----------------------------------------------------------- legitimate delivery (called by the gateway)
    def deliver(self, drone_id: str, cmd: dict, sig: bytes | None) -> dict:
        d = self.by_id[drone_id]
        res = d.handle_command(self, cmd, sig, GCS_IP, legit=True)
        if res["accepted"]:
            d.capture = {"cmd": dict(cmd), "sig": sig}
        return res

    # ----------------------------------------------------------- gateway-side actions
    def block_source(self, ip: str) -> bool:
        if ip == "rogue-drone":
            had = self.rogue is not None
            self.rogue = None
            return had
        added = ip not in self.blocked_ips
        self.blocked_ips.add(ip)
        return added

    def rate_limit(self, drone_id: str) -> None:
        self.by_id[drone_id].rate_limited = True

    def link_hop(self, drone_id: str) -> None:
        self.by_id[drone_id].link_hop = True

    # ----------------------------------------------------------- attacks (simulation only)
    def launch(self, kind: str, drone_id: str, opts: dict | None = None) -> dict | None:
        opts = opts or {}
        cat = ATTACK_CATEGORY.get(kind)
        d = self.by_id.get(drone_id)
        if cat is None or d is None:
            return None
        if any(a["active"] and a["drone"] == drone_id and a["cat"] == cat for a in self.attacks):
            return None
        at = {"id": len(self.attacks) + 1, "kind": kind, "cat": cat, "drone": drone_id, "t0": self.t, "active": True,
              "label": "", "from": ROGUE_IP, "lat": {}, "opts": opts}
        if kind == "gps_drift":
            rate = max(0.05, min(1.0, float(opts.get("rate", 0.25))))
            d.spoof.update(rate=rate, dir=math.pi / 4)
            at.update(label=f"GPS slow drift {rate:.2f} m/s", **{"from": "radio"})
        elif kind == "gps_jump":
            d.spoof["x"] += 80.0
            at.update(label="GPS sudden 80 m jump", **{"from": "radio"})
        elif kind == "jam":
            d.jam = True
            at.update(label="Control-link jamming", **{"from": "radio"})
        elif kind == "flood":
            self.add_device(ROGUE_IP, ROGUE_MAC, "Rogue laptop")
            d.flood = True
            at.update(label="Telemetry flood")
        elif kind == "rogue_drone":
            self.rogue = {"id": f"UNK-{ROGUE_DRONE_SYSID}", "sysid": ROGUE_DRONE_SYSID, "x": SECTOR[2] - 20, "y": 0.0}
            self.event("mesh_join_no_cert", d.id, sysid=ROGUE_DRONE_SYSID)
            at.update(label="Rogue drone joins mesh", **{"from": "radio"})
        else:
            self.add_device(ROGUE_IP, ROGUE_MAC, "Rogue laptop")
            if kind == "cmd_inject":
                mode = opts.get("mode") if opts.get("mode") in ("RTL", "LAND") else "RTL"
                sysid = GCS_SYSID if opts.get("impersonate") else ROGUE_SYSID
                cmd = self.make_command(d, "SET_MODE", {"mode": mode}, sysid)
                at["label"] = f"Forged SET_MODE {mode}, sysid {sysid}"
                d.handle_command(self, cmd, None, ROGUE_IP, legit=False, attack="cmd")
            elif kind == "replay":
                if not d.capture:
                    return None
                at["label"] = f"Replay of captured {d.capture['cmd']['kind']} ({d.capture['cmd']['id']})"
                d.handle_command(self, dict(d.capture["cmd"]), d.capture["sig"], ROGUE_IP, legit=False, attack="replay")
            elif kind == "param_tamper":
                name = opts.get("name") if opts.get("name") in TAMPER_VALUES else "FENCE_ENABLE"
                cmd = self.make_command(d, "PARAM_SET", {"name": name, "value": TAMPER_VALUES[name]}, ROGUE_SYSID)
                at["label"] = f"PARAM_SET {name}={TAMPER_VALUES[name]}"
                d.handle_command(self, cmd, None, ROGUE_IP, legit=False, attack="param")
            at["active"] = False  # one-shot effects: nothing to stop afterwards
        self.attacks.append(at)
        return at

    def clear_attacks(self, drone_id: str | None = None) -> int:
        n = 0
        for d in self.drones:
            if drone_id and d.id != drone_id:
                continue
            d.spoof.update(x=0.0, y=0.0, rate=0.0)
            d.jam = d.flood = d.rate_limited = d.link_hop = False
        if not drone_id:
            self.rogue = None
        for a in self.attacks:
            if a["active"] and (not drone_id or a["drone"] == drone_id):
                a["active"], n = False, n + 1
        return n

    def reset_drone(self, drone_id: str) -> None:
        d = self.by_id[drone_id]
        fresh = Drone(d.idx, len(self.drones), self.rng)
        fresh.seq, fresh.capture, fresh.seen_nonces = d.seq, d.capture, d.seen_nonces
        self.drones[self.drones.index(d)] = fresh
        self.by_id[drone_id] = fresh

    def snapshot(self, truth: bool) -> dict:
        return {"t": round(self.t, 1), "drones": [d.view(truth) for d in self.drones],
                "rogue": self.rogue, "nfz": NFZ, "sector": SECTOR, "home": HOME}
