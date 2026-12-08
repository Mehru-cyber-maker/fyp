"""Real cryptography for the C2 link.

* Session key: X25519 and ML-KEM-768 are both run, and their secrets are fed into one HKDF.
  An attacker has to break both to recover the key.
* Command signatures: ML-DSA-65 when the pure-Python `dilithium-py` package imports, otherwise Ed25519.
* Frames: AES-256-GCM with a counter nonce.

`kyber-py` / `dilithium-py` are educational pure-Python implementations. They are not constant-time and
have not been audited, so treat the PQC path as a demonstration, not as production cryptography.
"""
from __future__ import annotations

import os
import struct
import time
from dataclasses import dataclass, field

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

try:  # optional post-quantum libraries
    from kyber_py.ml_kem import ML_KEM_768
except Exception:  # pragma: no cover - exercised only when the package is missing
    ML_KEM_768 = None
try:
    from dilithium_py.ml_dsa import ML_DSA_65
except Exception:  # pragma: no cover
    ML_DSA_65 = None


def capabilities(pqc_enabled: bool = True) -> dict:
    return {
        "kem": "x25519+ml-kem-768" if (pqc_enabled and ML_KEM_768) else "x25519",
        "sig": "ml-dsa-65" if (pqc_enabled and ML_DSA_65) else "ed25519",
        "pqc_kem": bool(pqc_enabled and ML_KEM_768),
        "pqc_sig": bool(pqc_enabled and ML_DSA_65),
        "implementation": "pure-python (kyber-py, dilithium-py), not constant-time, not audited",
    }


def _raw_pub(pk: X25519PublicKey) -> bytes:
    return pk.public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)


# ---------------------------------------------------------------- signatures
class Signer:
    """Ground-station signing identity."""

    def __init__(self, pqc: bool = True):
        self.alg = "ml-dsa-65" if (pqc and ML_DSA_65) else "ed25519"
        if self.alg == "ml-dsa-65":
            self.public_key, self._sk = ML_DSA_65.keygen()
        else:
            self._sk = Ed25519PrivateKey.generate()
            self.public_key = self._sk.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)

    def sign(self, message: bytes) -> bytes:
        if self.alg == "ml-dsa-65":
            return ML_DSA_65.sign(self._sk, message)
        return self._sk.sign(message)

    @property
    def signature_len(self) -> int:
        return 3309 if self.alg == "ml-dsa-65" else 64


def verify_signature(alg: str, public_key: bytes, message: bytes, signature: bytes | None) -> bool:
    if not signature:
        return False
    try:
        if alg == "ml-dsa-65":
            return bool(ML_DSA_65.verify(public_key, message, signature))
        Ed25519PublicKey.from_public_bytes(public_key).verify(signature, message)
        return True
    except Exception:
        return False


# ---------------------------------------------------------------- sessions
@dataclass
class Session:
    """Established link key plus the facts the UI shows about its handshake."""
    alg: str
    key: bytes = field(repr=False)
    created: float
    handshake_bytes: int
    handshake_ms: float
    generation: int = 1
    _tx: int = 0
    _prefix: bytes = field(default_factory=lambda: os.urandom(4), repr=False)

    def seal(self, plaintext: bytes, aad: bytes = b"") -> bytes:
        self._tx += 1
        nonce = self._prefix + struct.pack(">Q", self._tx)
        return nonce + AESGCM(self.key).encrypt(nonce, plaintext, aad)

    def open(self, frame: bytes, aad: bytes = b"") -> bytes:
        return AESGCM(self.key).decrypt(frame[:12], frame[12:], aad)

    @property
    def age(self) -> float:
        return time.time() - self.created

    def public(self) -> dict:
        return {
            "alg": self.alg, "generation": self.generation, "age_s": round(self.age, 1),
            "handshake_bytes": self.handshake_bytes, "handshake_ms": round(self.handshake_ms, 2),
            "frames_sent": self._tx,
        }


class DroneIdentity:
    """Long-term key material a drone holds for the handshake."""

    def __init__(self, pqc: bool = True):
        self.pqc = bool(pqc and ML_KEM_768)
        self._x = X25519PrivateKey.generate()
        self.x_pub = _raw_pub(self._x.public_key())
        if self.pqc:
            self.kem_ek, self._kem_dk = ML_KEM_768.keygen()
        else:
            self.kem_ek, self._kem_dk = b"", None

    def accept(self, gcs_x_pub: bytes, kem_ct: bytes | None) -> bytes:
        ss = self._x.exchange(X25519PublicKey.from_public_bytes(gcs_x_pub))
        if self.pqc:
            ss += ML_KEM_768.decaps(self._kem_dk, kem_ct)
        return _kdf(ss, gcs_x_pub, self.x_pub)


def _kdf(shared: bytes, a: bytes, b: bytes) -> bytes:
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=b"skywarden-c2-v1|" + a + b).derive(shared)


def establish(drone: DroneIdentity, generation: int = 1) -> tuple[Session, Session]:
    """Run the whole handshake and return (ground-side session, drone-side session)."""
    t0 = time.perf_counter()
    eph = X25519PrivateKey.generate()
    gcs_pub = _raw_pub(eph.public_key())
    ss = eph.exchange(X25519PublicKey.from_public_bytes(drone.x_pub))
    ct = b""
    if drone.pqc:
        pq_ss, ct = ML_KEM_768.encaps(drone.kem_ek)
        ss += pq_ss
    gcs_key = _kdf(ss, gcs_pub, drone.x_pub)
    drone_key = drone.accept(gcs_pub, ct if drone.pqc else None)
    if gcs_key != drone_key:  # pragma: no cover - would indicate a library bug
        raise RuntimeError("handshake produced different keys")
    ms = (time.perf_counter() - t0) * 1000
    alg = "x25519+ml-kem-768" if drone.pqc else "x25519"
    size = len(gcs_pub) + len(ct) + len(drone.x_pub) + len(drone.kem_ek)  # bytes crossing the radio
    now = time.time()
    return (Session(alg, gcs_key, now, size, ms, generation), Session(alg, drone_key, now, size, ms, generation))


# ---------------------------------------------------------------- benchmark
def _timed(fn, repeat: int = 3):
    best, out = float("inf"), None
    for _ in range(repeat):
        t = time.perf_counter()
        out = fn()
        best = min(best, (time.perf_counter() - t) * 1000)
    return best, out


def benchmark(pqc: bool = True) -> dict:
    """Measure this machine. Sizes come from real outputs, times are best of 3 on pure-Python PQC."""
    rows: list[dict] = []
    msg = b"x" * 32

    def kem_row(name, keygen, encaps, decaps, quantum_safe):
        kg, (pk, sk) = _timed(keygen)
        en, (ss, ct) = _timed(lambda: encaps(pk))
        de, _ = _timed(lambda: decaps(sk, ct))
        rows.append({"name": name, "kind": "key exchange", "quantum_safe": quantum_safe, "public_key": len(pk),
                     "ciphertext": len(ct), "keygen_ms": round(kg, 3), "op1_ms": round(en, 3), "op2_ms": round(de, 3),
                     "op1": "encapsulate", "op2": "decapsulate"})

    def x_keygen():
        k = X25519PrivateKey.generate()
        return _raw_pub(k.public_key()), k

    def x_encaps(pk):
        e = X25519PrivateKey.generate()
        return e.exchange(X25519PublicKey.from_public_bytes(pk)), _raw_pub(e.public_key())

    def x_decaps(sk, ct):
        return sk.exchange(X25519PublicKey.from_public_bytes(ct))

    kem_row("X25519", x_keygen, x_encaps, x_decaps, False)
    if pqc and ML_KEM_768:
        kem_row("ML-KEM-768", ML_KEM_768.keygen, ML_KEM_768.encaps, ML_KEM_768.decaps, True)

    def sig_row(name, keygen, sign, verify, quantum_safe):
        kg, (pk, sk) = _timed(keygen)
        sg, sig = _timed(lambda: sign(sk, msg))
        vf, ok = _timed(lambda: verify(pk, msg, sig))
        rows.append({"name": name, "kind": "signature", "quantum_safe": quantum_safe, "public_key": len(pk),
                     "ciphertext": len(sig), "keygen_ms": round(kg, 3), "op1_ms": round(sg, 3), "op2_ms": round(vf, 3),
                     "op1": "sign", "op2": "verify", "verified": bool(ok)})

    def ed_keygen():
        k = Ed25519PrivateKey.generate()
        return k.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw), k

    sig_row("Ed25519", ed_keygen, lambda sk, m: sk.sign(m), lambda pk, m, s: verify_signature("ed25519", pk, m, s), False)
    if pqc and ML_DSA_65:
        sig_row("ML-DSA-65", ML_DSA_65.keygen, ML_DSA_65.sign, lambda pk, m, s: verify_signature("ml-dsa-65", pk, m, s), True)

    for r in rows:  # MAVLink 2 payloads hold 255 bytes, so large objects span several frames
        r["mavlink_frames"] = -(-(r["public_key"] + r["ciphertext"]) // 255)
    return {"rows": rows, "note": "Times measured on this host with pure-Python PQC; real firmware would use optimised C.",
            "capabilities": capabilities(pqc)}


def mosca(x_years: float, y_years: float, z_years: float) -> dict:
    """Mosca's inequality: data is already exposed if secrecy lifetime + migration time exceeds the time to a quantum computer."""
    total = x_years + y_years
    return {"x": x_years, "y": y_years, "z": z_years, "sum": total, "at_risk": total > z_years,
            "margin_years": round(z_years - total, 2)}
