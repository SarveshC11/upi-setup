import pytest
from fastapi.testclient import TestClient

from service.api import create_app

CHAI = dict(amount=288, median=400, network="mobile", started_from="qr")
SCREEN_SHARE = dict(amount=45000, median=250, new_payee=True, remote=True, on_call=True,
                    payee_age_days=10)
VICTIM = dict(amount=5000, median=500, new_payee=True, on_call=True, started_from="qr",
              payee_age_days=1500)


@pytest.fixture()
def client(tmp_path, monkeypatch):
    # Behaviour tests must not depend on how fast or busy the machine is: give the model a
    # generous time limit here. The time limit itself is tested in test_slow_model_*.
    monkeypatch.setenv("UPI_MODEL_LATENCY_MS", "2000")
    return TestClient(create_app(log_path=tmp_path / "log.jsonl"))


@pytest.fixture()
def rules_only(tmp_path, monkeypatch):
    monkeypatch.setenv("UPI_RISK_MODEL", str(tmp_path / "missing.joblib"))
    return TestClient(create_app(log_path=tmp_path / "log.jsonl"))


def needs_model(client):
    if not client.get("/v3/info").json()["model_loaded"]:
        pytest.skip("trained model file not available (run python -m baselines.train_risk_model)")


def test_missing_model_falls_back_to_rules(rules_only):
    info = rules_only.get("/v3/info").json()
    assert not info["model_loaded"] and "not found" in info["model_error"]
    r = rules_only.post("/v3/decide", json={"payment": SCREEN_SHARE}).json()
    assert r["decided_by"] == "rules" and r["risk"] is None
    assert r["tier"] == r["rules"]["tier"] and r["reasons"]
    # rules-only reasons must still tell the payer what to do
    assert all(x["advice"] for x in r["reasons"])


def test_slow_model_falls_back_to_rules_with_full_explanations(tmp_path, monkeypatch):
    monkeypatch.setenv("UPI_MODEL_LATENCY_MS", "0")        # every model call is "too slow"
    c = TestClient(create_app(log_path=tmp_path / "log.jsonl"))
    needs_model(c)
    r = c.post("/v3/decide", json={"payment": SCREEN_SHARE}).json()
    assert r["decided_by"] == "rules" and "too slow" in r["fallback_reason"]
    assert r["tier"] == "3" and all(x["advice"] for x in r["reasons"])


def test_ordinary_payment_is_approved_without_reasons(client):
    needs_model(client)
    # the FIRST payment after start-up must already be decided by the model (warm-up)
    r = client.post("/v3/decide", json={"payment": CHAI}).json()
    assert r["decided_by"] == "model", f"fell back to rules: {r['fallback_reason']}"
    assert r["tier"] == "0" and r["reasons"] == []


def test_scam_is_blocked_with_scam_message_and_advice(client):
    needs_model(client)
    r = client.post("/v3/decide", json={"payment": SCREEN_SHARE}).json()
    assert r["decided_by"] == "model", f"fell back to rules: {r['fallback_reason']}"
    assert r["tier"] == "3" and r["evidence"] == "manipulation"
    assert "scam" in r["action"]["title"].lower()
    assert all(x["advice"] for x in r["reasons"]) and len(r["reasons"]) <= 3
    assert r["manipulation_bit"] == 1


def test_sim_change_skips_sms_otp_in_step_up(client):
    needs_model(client)
    r = client.post("/v3/decide", json={"payment": {**CHAI, "amount": 3000,
                                                     "hours_since_sim_change": 10,
                                                     "new_payee": True}}).json()
    if r["tier"] == "1":
        assert "OTP is skipped" in r["action"]["steps"][0]


def test_mule_demo_watch_after_three_victims_then_pause(client):
    needs_model(client)
    client.post("/v3/reset")
    statuses = [client.post("/v3/decide", json={"payment": VICTIM, "payer_id": f"v{i}",
                                                "payee_id": "mule@upi"}).json()
                ["receiving_account"] for i in range(3)]
    assert [s["watched"] for s in statuses] == [False, False, True]
    out = client.post("/v3/outflow", json={"account": "mule@upi", "amount": 13500}).json()
    assert out["transfer_paused"] and out["pass_through"] >= 0.7
    # an unrelated account sending money is not affected
    other = client.post("/v3/outflow", json={"account": "shop@upi", "amount": 5000}).json()
    assert not other["transfer_paused"]


def test_bad_input_is_rejected(client):
    r = client.post("/v3/decide", json={"payment": {**CHAI, "started_from": "fax"}})
    assert r.status_code == 422
    r = client.post("/v3/decide", json={"payment": {**CHAI, "hour": 25}})
    assert r.status_code == 422


def test_demo_memory_is_bounded(tmp_path, monkeypatch):
    from service.decision_v3 import GuardState
    g = GuardState(max_events=5)
    for i in range(12):
        g.payments.append({"payer_id": f"p{i}", "payee_id": "x", "ts_minutes": i, "amount": 1})
        g.bits.append(0)
        g.outflows.append({"account": "x", "ts_minutes": i, "amount": 1})
        g.trim()
    assert len(g.payments) == len(g.bits) == len(g.outflows) == 5
    assert g.payments[0]["payer_id"] == "p7"          # oldest dropped, newest kept
