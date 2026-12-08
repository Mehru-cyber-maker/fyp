import pytest

from conftest import PW, login


def test_requires_auth(client):
    assert client.get("/api/state").status_code == 401
    assert client.get("/api/health").status_code == 200


def test_login_failure_and_throttle(client):
    for _ in range(5):
        assert client.post("/api/auth/login", json={"email": "admin@skywarden.local", "password": "bad"}).status_code == 401
    assert client.post("/api/auth/login", json={"email": "admin@skywarden.local", "password": PW}).status_code == 429


def test_role_checks(client):
    a, o, n = login(client, "admin"), login(client, "operator"), login(client, "analyst")
    assert client.get("/api/users", headers=a).status_code == 200
    assert client.get("/api/users", headers=o).status_code == 403
    assert client.post("/api/lab/attack", headers=n, json={"kind": "jam", "drone": "UAV-01"}).status_code == 403
    assert client.post("/api/lab/attack", headers=o, json={"kind": "jam", "drone": "UAV-01"}).status_code == 200
    assert client.post("/api/commands", headers=n, json={"drone": "UAV-01", "kind": "SET_MODE", "params": {"mode": "RTL"}}).status_code == 403
    assert client.get("/api/crypto/benchmark", headers=o).status_code == 403


def test_full_flow_attack_approve_report_audit(client):
    h = login(client, "operator")
    eng = client.app.state.engine
    assert client.post("/api/lab/attack", headers=h, json={"kind": "gps_drift", "drone": "UAV-01"}).status_code == 200
    eng.advance(80)
    q = client.get("/api/queue", headers=h).json()
    assert q
    r = client.post(f"/api/incidents/{q[0]['id']}/approve", headers=h)
    assert r.status_code == 200 and r.json()["status"] == "contained"
    assert client.post(f"/api/incidents/{q[0]['id']}/approve", headers=h).status_code == 409
    assert "GPS spoofing" in client.get(f"/api/incidents/{q[0]['id']}/report", headers=h).text
    assert "<pre>" in client.get(f"/api/incidents/{q[0]['id']}/report?format=html", headers=h).text
    assert client.get("/api/audit/verify", headers=h).json()["ok"]
    assert client.get("/api/lab/results", headers=h).json()["kpis"]["commands_without_approval"] == 0


def test_input_validation_and_misc(client):
    h = login(client, "admin")
    assert client.post("/api/lab/attack", headers=h, json={"kind": "nope", "drone": "UAV-01"}).status_code == 400
    assert client.post("/api/commands", headers=h, json={"drone": "UAV-99", "kind": "SET_MODE", "params": {"mode": "RTL"}}).status_code == 400
    assert client.post("/api/commands", headers=h, json={"drone": "UAV-01", "kind": "FORMAT_DISK"}).status_code == 400
    assert client.get("/api/incidents/INC-9999", headers=h).status_code == 404
    assert client.post("/api/users", headers=h, json={"email": "x@y.z", "password": "short", "role": "admin"}).status_code == 422
    assert len(client.get("/api/catalog", headers=h).json()) == 12
    assert client.get("/api/crypto/mosca?x=10&y=5&z=12", headers=h).json()["at_risk"] is True
    assert client.post("/api/audit/tamper-demo", headers=h).status_code in (200, 409)
    assert client.get("/api/audit/verify", headers=h).json()["ok"]
    assert client.post("/api/copilot", headers=h, json={"question": "status"}).json()["answer"]


def test_mfa_flow(client):
    from app import security
    h = login(client, "operator")
    s = client.post("/api/auth/mfa/setup", headers=h).json()
    assert client.post("/api/auth/mfa/enable", headers=h, json={"code": "000000"}).status_code == 400
    assert client.post("/api/auth/mfa/enable", headers=h, json={"code": security.totp(s["secret"])}).status_code == 200
    r = client.post("/api/auth/login", json={"email": "operator@skywarden.local", "password": PW})
    assert r.status_code == 401 and r.json()["mfa_required"]
    r = client.post("/api/auth/login", json={"email": "operator@skywarden.local", "password": PW, "code": security.totp(s["secret"])})
    assert r.status_code == 200


def test_websocket_tick_and_auth(client):
    h = login(client, "analyst")
    token = h["Authorization"][7:]
    with pytest.raises(Exception):
        with client.websocket_connect("/ws?token=bad"):
            pass
    eng = client.app.state.engine
    with client.websocket_connect(f"/ws?token={token}") as ws:
        assert ws.receive_json()["type"] == "hello"
        eng.advance(1)
        eng._pending_alerts.clear()
        import json
        for q in list(eng.subscribers):
            q.put_nowait(json.dumps(eng.tick_payload()))
        t = ws.receive_json()
        assert t["type"] == "tick" and len(t["drones"]) == 8


def test_security_headers_and_static(client):
    r = client.get("/")
    assert r.status_code == 200 and "SkyWarden" in r.text
    assert r.headers["x-frame-options"] == "DENY" and "default-src 'self'" in r.headers["content-security-policy"]


def test_supabase_token_accepted_when_configured(tmp_path):
    import time
    from fastapi.testclient import TestClient
    from app.config import load_settings
    from app.main import create_app
    from test_security import _jwt
    st = load_settings(data_dir=tmp_path, autostart=False, supabase_jwt_secret="sb-secret", cors_origins=("https://app.example",))
    with TestClient(create_app(st)) as c:
        tok = _jwt("sb-secret", {"sub": "u1", "email": "x@y.z", "aud": "authenticated", "exp": time.time() + 60, "app_metadata": {"role": "operator"}})
        h = {"Authorization": "Bearer " + tok}
        assert c.get("/api/state", headers=h).status_code == 200
        assert c.get("/api/auth/me", headers=h).json()["external"] is True
        assert c.post("/api/lab/attack", headers=h, json={"kind": "jam", "drone": "UAV-01"}).status_code == 200
        assert c.get("/api/users", headers=h).status_code == 403
        assert c.get("/api/state", headers={"Authorization": "Bearer " + tok + "x"}).status_code == 401
        with c.websocket_connect("/ws?token=" + tok) as ws:
            assert ws.receive_json()["type"] == "hello"
