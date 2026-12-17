"""Dashboard support: tier-aligned risk score, demo clock, follow the hop, video KYC, network."""
import pytest
from fastapi.testclient import TestClient

from service.api import create_app
from service.decision_v3 import TIER_BANDS, score_in_band, tier_aligned_score

# A coached victim: on a call, paying someone new. The model gives a step-up or a hold (the
# victim confirms, so the money still arrives) and sets the manipulation bit.
VICTIM = dict(amount=2500, median=800, new_payee=True, on_call=True, payee_age_days=400)
CUSTOMER = dict(amount=350, median=400, started_from="qr", network="mobile")
SCREEN_SHARE = dict(amount=45000, median=250, new_payee=True, remote=True, on_call=True,
                    payee_age_days=10)


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("UPI_MODEL_LATENCY_MS", "2000")
    c = TestClient(create_app(log_path=tmp_path / "log.jsonl"))
    if not c.get("/v3/info").json()["model_loaded"]:
        pytest.skip("trained model file not available (run python -m baselines.train_risk_model)")
    return c


def pay(c, payment, payer, payee, ts):
    return c.post("/v3/decide", json={"payment": payment, "payer_id": payer,
                                      "payee_id": payee, "ts_minutes": ts}).json()


def accounts(c):
    return {a["id"]: a for a in c.get("/v3/network").json()["accounts"]}


# ------------------------------------------------------------------ the 0-100 score
def test_score_bands_line_up_with_tier_thresholds():
    cuts = [0.016, 0.12, 0.40]
    assert tier_aligned_score(0.0, cuts, 1.0) == 0
    assert tier_aligned_score(0.016, cuts, 1.0) == pytest.approx(25)
    assert tier_aligned_score(0.12, cuts, 1.0) == pytest.approx(50)
    assert tier_aligned_score(0.40, cuts, 1.0) == pytest.approx(75)
    assert tier_aligned_score(1.0, cuts, 1.0) == pytest.approx(100)
    assert 0 < tier_aligned_score(0.008, cuts, 1.0) < 25
    # rules scale (0-100 points, thresholds 20/50/70)
    assert tier_aligned_score(70, [20, 50, 70], 100) == pytest.approx(75)


def test_score_is_kept_inside_the_band_of_the_tier_given():
    assert score_in_band(3, "3") == 75          # raised by the rules floor
    assert score_in_band(99.9, "2") == 74
    assert score_in_band(30.7, "1") == 30


def test_every_decision_shows_a_score_that_matches_its_tier(client):
    for p in (CUSTOMER, VICTIM, SCREEN_SHARE):
        r = client.post("/v3/decide", json={"payment": p}).json()
        lo, hi = TIER_BANDS[r["tier"]]
        assert lo <= r["risk_score"] <= hi, r


def test_info_lists_bands_and_guard_settings(client):
    info = client.get("/v3/info").json()
    assert info["tier_bands"]["3"] == [75, 100]
    assert info["guard"]["payers"] == 3 and info["guard"]["pass_through"] == 0.7


# ------------------------------------------------------------------ mule story
def test_mule_story_watch_pause_hop_and_kyc(client):
    for i in range(2):                                   # two victims, then an early hop
        r = pay(client, VICTIM, f"victim{i}", "mule", 10 + i * 10)
        assert r["manipulation_bit"] == 1 and r["tier"] in ("1", "2")
    out = client.post("/v3/outflow", json={"account": "mule", "amount": 4000,
                                           "to_account": "mule2", "ts_minutes": 25}).json()
    assert not out["transfer_paused"]                    # not watched yet: money escapes
    for i in range(2, 5):
        r = pay(client, VICTIM, f"victim{i}", "mule", 30 + i * 10)
    assert r["receiving_account"]["watched"]
    assert accounts(client)["mule"]["status"] == "watched"

    out = client.post("/v3/outflow", json={"account": "mule", "amount": 6000,
                                           "to_account": "mule3", "ts_minutes": 80}).json()
    assert out["transfer_paused"] and out["hold_reason"].startswith("guard")
    acc = accounts(client)
    assert acc["mule"]["status"] == "paused" and acc["mule"]["held"] == 6000
    # follow the hop: the Rs 4,000 that already left is traced to mule2
    assert acc["mule2"]["status"] == "traced" and acc["mule2"]["traced_to_hold"] == 4000
    out = client.post("/v3/outflow", json={"account": "mule2", "amount": 10000,
                                           "to_account": "cashout", "ts_minutes": 90}).json()
    assert out["transfer_paused"] and out["held_amount"] == 4000   # only the traced amount
    assert out["hold_reason"].startswith("follow the hop")

    # video KYC: the fake account fails and stays paused
    assert client.post("/v3/kyc", json={"account": "mule", "result": "fail"}).json()[
        "status"] == "kyc_failed"
    later = client.post("/v3/outflow", json={"account": "mule", "amount": 1500,
                                             "ts_minutes": 95}).json()
    assert later["transfer_paused"] and "KYC failed" in later["hold_reason"]


def test_honest_account_is_released_by_kyc(client):
    for i in range(4):
        pay(client, VICTIM, f"buyer{i}", "seller", 10 + i * 5)
    out = client.post("/v3/outflow", json={"account": "seller", "amount": 8000,
                                           "to_account": "supplier", "ts_minutes": 40}).json()
    assert out["transfer_paused"]
    st = client.post("/v3/kyc", json={"account": "seller", "result": "pass"}).json()
    assert st["status"] == "kyc_cleared"
    net = client.get("/v3/network").json()
    t = next(x for x in net["transfers"] if x["from"] == "seller")
    assert t["released"] and not t["paused"]
    # cleared for the watch period: the next transfer goes through
    out = client.post("/v3/outflow", json={"account": "seller", "amount": 1500,
                                           "ts_minutes": net["now_minutes"] + 5}).json()
    assert not out["transfer_paused"]


def test_busy_small_business_is_never_watched(client):
    t = 0
    for i in range(30):                                  # ordinary customers
        t += 3
        pay(client, CUSTOMER, f"cust{i}", "kirana", t)
        if i % 10 == 5:                                  # a few customers happen to be on a call
            pay(client, VICTIM, f"oncall{i}", "kirana", t + 1)
    acc = accounts(client)["kirana"]
    assert acc["flagged_payers"] == 3 and not acc["watched"] and acc["status"] == "normal"
    out = client.post("/v3/outflow", json={"account": "kirana", "amount": 9000,
                                           "to_account": "wholesaler", "ts_minutes": t + 5}).json()
    assert not out["transfer_paused"]


def test_blocked_payment_moves_no_money(client):
    r = pay(client, SCREEN_SHARE, "v", "fresh_mule", 5)
    assert r["tier"] == "3"
    net = client.get("/v3/network").json()
    assert net["payments"][0]["delivered"] is False
    acc = {a["id"]: a for a in net["accounts"]}["fresh_mule"]
    assert acc["received"] == 0 and acc["payments_in"] == 0


def test_clock_advance_and_reset(client):
    t0 = client.get("/v3/network").json()["now_minutes"]
    t1 = client.post("/v3/advance", json={"minutes": 120}).json()["now_minutes"]
    assert t1 >= t0 + 120
    pay(client, VICTIM, "a", "b", None)
    client.post("/v3/reset")
    net = client.get("/v3/network").json()
    assert net["payments"] == [] and net["now_minutes"] < 60
    assert client.post("/v3/advance", json={"minutes": 0}).status_code == 422
    assert client.post("/v3/kyc", json={"account": "x", "result": "maybe"}).status_code == 422


def test_results_endpoint_serves_step3_table(client):
    r = client.get("/v3/results").json()
    if not r["available"]:
        pytest.skip("results/policy_comparison not generated")
    names = [p["policy"] for p in r["policies"]]
    assert "today" in names and "full_system" in names
    full = next(p for p in r["policies"] if p["policy"] == "full_system")
    today = next(p for p in r["policies"] if p["policy"] == "today")
    assert full["scam_money_stopped_pct"] > today["scam_money_stopped_pct"]
