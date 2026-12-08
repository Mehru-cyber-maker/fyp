import pytest

from app import crypto
from app.audit import AuditLog
from app.db import Database


def test_audit_chain_detects_edit(tmp_path):
    db = Database(tmp_path / "a.db")
    log = AuditLog(db)
    for i in range(5):
        log.append("u", "admin", "act", {"i": i})
    assert log.verify()["ok"]
    db.execute("UPDATE audit SET detail='{\"i\":99}' WHERE id=3")
    res = log.verify()
    assert not res["ok"] and res["broken_at"] == 3


def test_audit_chain_detects_deletion(tmp_path):
    db = Database(tmp_path / "a.db")
    log = AuditLog(db)
    for i in range(5):
        log.append("u", "admin", "act", {"i": i})
    db.execute("DELETE FROM audit WHERE id=2")
    assert not log.verify()["ok"]


@pytest.mark.parametrize("pqc", [True, False])
def test_signature_roundtrip_and_forgery(pqc):
    s = crypto.Signer(pqc)
    sig = s.sign(b"SET_MODE RTL")
    assert crypto.verify_signature(s.alg, s.public_key, b"SET_MODE RTL", sig)
    assert not crypto.verify_signature(s.alg, s.public_key, b"SET_MODE LAND", sig)
    assert not crypto.verify_signature(s.alg, s.public_key, b"SET_MODE RTL", None)
    assert not crypto.verify_signature(s.alg, s.public_key, b"SET_MODE RTL", b"\x00" * len(sig))


@pytest.mark.parametrize("pqc", [True, False])
def test_session_handshake_and_frames(pqc):
    gcs, drone = crypto.establish(crypto.DroneIdentity(pqc))
    assert gcs.key == drone.key
    frame = gcs.seal(b"telemetry", b"aad")
    assert drone.open(frame, b"aad") == b"telemetry"
    with pytest.raises(Exception):
        drone.open(frame, b"other-aad")
    tampered = bytearray(frame)
    tampered[-1] ^= 1
    with pytest.raises(Exception):
        drone.open(bytes(tampered), b"aad")


def test_mosca():
    assert crypto.mosca(10, 5, 12)["at_risk"] is True
    assert crypto.mosca(2, 2, 12)["at_risk"] is False
