import pytest

from app.gateway import ApprovalRequired

ATTACKS = {
    "gps_drift": ("gps", {}), "gps_jump": ("gps", {}), "jam": ("jam", {}), "flood": ("flood", {}),
    "cmd_inject": ("cmd", {"impersonate": True}), "replay": ("replay", {}), "param_tamper": ("param", {}), "rogue_drone": ("rogue", {}),
}


def test_clean_flight_has_no_alerts(engine):
    engine.advance(300)
    assert engine.kpis()["alerts"] == 0
    assert engine.pipeline.stats["incidents"] == 0


@pytest.mark.parametrize("kind", sorted(ATTACKS))
def test_each_attack_is_detected_with_right_category(engine, kind):
    cat, opts = ATTACKS[kind]
    engine.advance(30)
    assert engine.launch_attack(kind, "UAV-03", opts, "test")
    engine.advance(120)
    res = [r for r in engine.results() if r["drone"] == "UAV-03"][0]
    assert any(v is not None for v in res["latency"].values()), res
    assert any(i["category"] == cat for i in engine.db.query("SELECT category FROM incidents"))


def test_signing_off_lets_forgery_through_and_on_blocks_it(engine):
    engine.sim.signing_enforced = False
    engine.launch_attack("cmd_inject", "UAV-01", {"impersonate": True}, "test")
    engine.advance(5)
    assert engine.sim.by_id["UAV-01"].mode != "AUTO"
    engine.clear_attacks(None, "test")
    engine.reset_drone("UAV-01", "test")
    engine.sim.signing_enforced = True
    engine.launch_attack("cmd_inject", "UAV-01", {"impersonate": True}, "test")
    engine.advance(5)
    assert engine.sim.by_id["UAV-01"].mode == "AUTO"


def test_gateway_refuses_unapproved_aircraft_command(engine):
    with pytest.raises(ApprovalRequired):
        engine.gateway.dispatch("UAV-01", "SET_MODE", {"mode": "RTL"}, requested_by="responder")
    assert engine.kpis()["commands_without_approval"] == 0
    assert engine.gateway.dispatch("UAV-01", "SET_MODE", {"mode": "HOLD"}, requested_by="op", approved_by="op@x")["status"] == "delivered"


async def test_approval_flow_contains_incident(engine):
    engine.launch_attack("gps_drift", "UAV-02", {}, "test")
    engine.advance(80)
    q = engine.pipeline.queue()
    assert q and q[0]["status"] == "awaiting_approval"
    out = await engine.decide(q[0]["id"], True, {"email": "op@x", "role": "operator"})
    assert out["status"] == "contained" and all(r["status"] == "delivered" for r in out["results"])
    assert engine.audit.verify()["ok"]
    assert engine.db.one("SELECT approved_by FROM commands WHERE incident_id=? AND kind='SET_MODE'", (q[0]["id"],))["approved_by"] == "op@x"


async def test_decline_sends_nothing(engine):
    engine.launch_attack("gps_drift", "UAV-02", {}, "test")
    engine.advance(80)
    inc = engine.pipeline.queue()[0]
    before = engine.db.one("SELECT COUNT(*) AS n FROM commands")["n"]
    out = await engine.decide(inc["id"], False, {"email": "op@x", "role": "operator"})
    assert out["status"] == "declined"
    assert engine.db.one("SELECT COUNT(*) AS n FROM commands")["n"] == before
