"""Password hashing, signed session tokens, TOTP (RFC 6238), role permissions, login throttle."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import struct
import time
from collections import defaultdict, deque

ROLES = ("admin", "operator", "analyst")

# What each role may do. Anything not listed is denied.
PERMISSIONS = {
    "analyst": {"read", "copilot", "report"},
    "operator": {"read", "copilot", "report", "approve", "lab", "rekey"},
    "admin": {"read", "copilot", "report", "approve", "lab", "rekey", "users", "audit_admin", "benchmark"},
}


def can(role: str, perm: str) -> bool:
    return perm in PERMISSIONS.get(role, set())


# ---------- passwords ----------
_N, _R, _P = 2 ** 14, 8, 1


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode(), salt=salt, n=_N, r=_R, p=_P, dklen=32)
    return "scrypt${}${}${}${}${}".format(_N, _R, _P, base64.b64encode(salt).decode(), base64.b64encode(dk).decode())


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, n, r, p, salt_b64, dk_b64 = stored.split("$")
        if scheme != "scrypt":
            return False
        salt, want = base64.b64decode(salt_b64), base64.b64decode(dk_b64)
        got = hashlib.scrypt(password.encode(), salt=salt, n=int(n), r=int(r), p=int(p), dklen=len(want))
        return hmac.compare_digest(got, want)
    except Exception:
        return False


# ---------- tokens ----------
def _b64u(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _unb64u(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def issue_token(secret: str, uid: int, email: str, role: str, ttl: int, now: float | None = None) -> str:
    now = time.time() if now is None else now
    body = _b64u(json.dumps({"uid": uid, "email": email, "role": role, "exp": int(now + ttl)}, separators=(",", ":")).encode())
    sig = _b64u(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest())
    return f"{body}.{sig}"


def verify_token(secret: str, token: str, now: float | None = None) -> dict | None:
    try:
        body, sig = token.split(".")
        want = _b64u(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, want):
            return None
        data = json.loads(_unb64u(body))
        if data["exp"] < (time.time() if now is None else now) or data["role"] not in ROLES:
            return None
        return data
    except Exception:
        return None


def verify_supabase_jwt(secret: str, token: str, now: float | None = None) -> dict | None:
    """Verify a Supabase Auth access token (HS256). Role comes from app_metadata.role, which only the project owner can set."""
    try:
        head, body, sig = token.split(".")
        if json.loads(_unb64u(head)).get("alg") != "HS256":
            return None
        want = _b64u(hmac.new(secret.encode(), f"{head}.{body}".encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, want):
            return None
        data = json.loads(_unb64u(body))
        if data.get("exp", 0) < (time.time() if now is None else now) or data.get("aud") != "authenticated":
            return None
        role = (data.get("app_metadata") or {}).get("role")
        return {"uid": -1, "email": data.get("email") or data.get("sub", "unknown"), "role": role if role in ROLES else "analyst", "external": True, "sub": data.get("sub")}
    except Exception:
        return None


# ---------- TOTP ----------
def new_totp_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def totp(secret_b32: str, at: float | None = None, digits: int = 6, step: int = 30) -> str:
    key = base64.b32decode(secret_b32 + "=" * (-len(secret_b32) % 8), casefold=True)
    counter = int((time.time() if at is None else at) // step)
    mac = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    off = mac[-1] & 0x0F
    code = (struct.unpack(">I", mac[off:off + 4])[0] & 0x7FFFFFFF) % (10 ** digits)
    return str(code).zfill(digits)


def verify_totp(secret_b32: str, code: str, at: float | None = None, window: int = 1) -> bool:
    code = (code or "").strip()
    now = time.time() if at is None else at
    return any(hmac.compare_digest(totp(secret_b32, now + d * 30), code) for d in range(-window, window + 1))


def totp_uri(secret_b32: str, email: str, issuer: str = "SkyWarden") -> str:
    return f"otpauth://totp/{issuer}:{email}?secret={secret_b32}&issuer={issuer}&digits=6&period=30"


# ---------- login throttle ----------
class LoginThrottle:
    def __init__(self, limit: int = 5, window: float = 300.0):
        self.limit, self.window = limit, window
        self._fails: dict[str, deque[float]] = defaultdict(deque)

    def _prune(self, key: str, now: float) -> deque:
        q = self._fails[key]
        while q and now - q[0] > self.window:
            q.popleft()
        return q

    def blocked(self, key: str, now: float | None = None) -> bool:
        now = time.time() if now is None else now
        return len(self._prune(key, now)) >= self.limit

    def fail(self, key: str, now: float | None = None) -> None:
        now = time.time() if now is None else now
        self._prune(key, now).append(now)

    def clear(self, key: str) -> None:
        self._fails.pop(key, None)
