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
