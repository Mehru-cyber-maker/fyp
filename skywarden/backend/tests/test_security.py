import time

from app import security


def test_password_hash_roundtrip():
    h = security.hash_password("correct horse battery")
    assert security.verify_password("correct horse battery", h)
    assert not security.verify_password("wrong", h)


def test_token_valid_expired_and_tampered():
    t = security.issue_token("k", 1, "a@b", "admin", 60)
    assert security.verify_token("k", t)["role"] == "admin"
    assert security.verify_token("other", t) is None
    assert security.verify_token("k", t, now=time.time() + 120) is None
    body, sig = t.split(".")
    assert security.verify_token("k", body + "." + sig[:-2] + "AA") is None


def test_totp_rfc6238_vector():
    import base64
    secret = base64.b32encode(b"12345678901234567890").decode()
    assert security.totp(secret, at=59, digits=6) == "287082"
    assert security.verify_totp(secret, "287082", at=59)


def test_role_permissions():
    assert security.can("operator", "approve") and not security.can("analyst", "approve")
    assert security.can("admin", "users") and not security.can("operator", "users")
    assert not security.can("nobody", "read")


def test_login_throttle():
    t = security.LoginThrottle(limit=3, window=60)
    for _ in range(3):
        t.fail("k", now=100)
    assert t.blocked("k", now=101)
    assert not t.blocked("k", now=1000)


def _jwt(secret, payload, alg="HS256"):
    import base64, hashlib, hmac, json
    b = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b"=").decode()
    h, p = b({"alg": alg, "typ": "JWT"}), b(payload)
    sig = base64.urlsafe_b64encode(hmac.new(secret.encode(), f"{h}.{p}".encode(), hashlib.sha256).digest()).rstrip(b"=").decode()
    return f"{h}.{p}.{sig}"


def test_supabase_jwt():
    ok = {"sub": "u1", "email": "a@b.c", "aud": "authenticated", "exp": time.time() + 60, "app_metadata": {"role": "operator"}}
    assert security.verify_supabase_jwt("s", _jwt("s", ok))["role"] == "operator"
    assert security.verify_supabase_jwt("other", _jwt("s", ok)) is None
    assert security.verify_supabase_jwt("s", _jwt("s", {**ok, "exp": time.time() - 5})) is None
    assert security.verify_supabase_jwt("s", _jwt("s", {**ok, "aud": "anon"})) is None
    assert security.verify_supabase_jwt("s", _jwt("s", {**ok, "app_metadata": {"role": "root"}}))["role"] == "analyst"
    assert security.verify_supabase_jwt("s", _jwt("s", ok, alg="none")) is None
