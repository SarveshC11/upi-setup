import numpy as np
import pandas as pd
import pytest

from policy.receiver_guard import (
    BitConfig,
    GuardConfig,
    load_layer2_config,
    manipulation_bit,
    manipulation_context,
    run_guard,
)

GUARD = GuardConfig(full_weight_amount=2000, half_life_hours=24, lookback_hours=168,
                    score_threshold=2.0, min_flagged_payers=3, min_flagged_share=0.3,
                    hold_hours=48)


def payments(rows):
    """rows: (payer, payee, minute, amount, bit)"""
    df = pd.DataFrame(rows, columns=["payer_id", "payee_id", "ts_minutes", "amount", "bit"])
    return df.drop(columns="bit"), df["bit"].to_numpy()


def test_shipped_config_is_valid():
    cfg = load_layer2_config()
    assert cfg.manipulation_bit.min_risk == "tier1"
    assert cfg.receiver_guard.min_flagged_payers >= 2


def test_mule_trips_after_enough_distinct_flagged_victims():
    df, bits = payments([(f"v{i}", "M", 60.0 * i, 5000, 1) for i in range(5)])
    out = run_guard(df, bits, GUARD)
    assert list(out["trips"]) == [False, False, True, False, False]
    assert list(out["held"]) == [False, False, True, True, True]
    assert out["hold_started_at"].iloc[3] == 120.0


def test_one_payer_repeating_never_counts_as_many():
    df, bits = payments([("same", "M", 10.0 * i, 5000, 1) for i in range(10)])
    out = run_guard(df, bits, GUARD)
    assert not out["held"].any()
    assert out["flagged_payers"].max() == 1


def test_tiny_abuse_payments_cannot_freeze_a_shop():
    rows = [(f"a{i}", "SHOP", 5.0 * i, 50, 1) for i in range(8)]      # 8 abusers, ₹50 each
    df, bits = payments(rows)
    out = run_guard(df, bits, GUARD)
    assert not out["held"].any()
    assert out["guard_score"].max() < GUARD.score_threshold


def test_busy_shop_with_some_flagged_customers_is_not_held():
    rng = np.random.default_rng(0)
    rows = [(f"c{i}", "SHOP", float(rng.uniform(0, 7 * 1440)), 300, 0) for i in range(400)]
    rows += [(f"f{i}", "SHOP", float(rng.uniform(0, 7 * 1440)), 5000, 1) for i in range(10)]
    df, bits = payments(rows)
    out = run_guard(df, bits, GUARD)
    assert not out["held"].any()
    # once the shop has its normal crowd of customers, the flagged share is far below 30%
    later = df["ts_minutes"] > 1440
    assert out.loc[later, "flagged_share"].max() < GUARD.min_flagged_share


def test_flags_spread_over_weeks_fade_away():
    df, bits = payments([(f"v{i}", "M", i * 5 * 1440.0, 5000, 1) for i in range(5)])
    out = run_guard(df, bits, GUARD)
    assert not out["held"].any()


def test_hold_expires_and_unflagged_payments_do_not_trip():
    rows = [(f"v{i}", "M", 60.0 * i, 5000, 1) for i in range(3)]
    rows += [("late", "M", 120.0 + 49 * 60, 5000, 0)]          # after the 48 h hold
    df, bits = payments(rows)
    out = run_guard(df, bits, GUARD)
    assert out["trips"].iloc[2] and not out["held"].iloc[3]


def test_result_is_aligned_with_input_order_and_ignores_labels():
    rows = [(f"v{i}", "M", 60.0 * (4 - i), 5000, 1) for i in range(5)]   # reverse time order
    df, bits = payments(rows)
    df["kind"] = "attack"                                               # must not matter
    out = run_guard(df, bits, GUARD)
    same = run_guard(df.drop(columns="kind"), bits, GUARD)
    assert out.equals(same)
    assert list(out.index) == list(df.index)
    assert out.loc[2, "trips"]        # third payment in TIME order is row 2 here


def test_manipulation_bit_needs_context_and_risk():
    cfg = BitConfig(context={"on_call": True, "remote": True, "link": True,
                             "qr_to_new_payee": True, "collect": True}, min_risk=0.1)
    df = pd.DataFrame({
        "on_call":      [True,  True,  False, False, False, False],
        "remote":       [False, False, False, False, False, False],
        "started_from": ["manual", "manual", "link", "qr", "qr", "manual"],
        "new_payee":    [True,  True,  True,  True,  False, True],
        "is_collect":   [False, False, False, False, False, False],
    })
    risk = np.array([0.5, 0.05, 0.5, 0.5, 0.5, 0.9])
    assert list(manipulation_context(df, cfg)) == [True, True, True, True, False, False]
    # high risk but no manipulation context (e.g. stolen phone) -> 0: that is layer 1's job
    assert list(manipulation_bit(df, risk, cfg)) == [1, 0, 1, 1, 0, 0]


def test_tier_threshold_lookup():
    cfg = BitConfig(context={k: True for k in ("on_call", "remote", "link",
                                               "qr_to_new_payee", "collect")},
                    min_risk="tier2")
    df = pd.DataFrame({"on_call": [True], "remote": [False], "started_from": ["manual"],
                       "new_payee": [False], "is_collect": [False]})
    assert manipulation_bit(df, np.array([0.05]), cfg, {"1": 0.01, "2": 0.06, "3": 0.3})[0] == 0
    assert manipulation_bit(df, np.array([0.07]), cfg, {"1": 0.01, "2": 0.06, "3": 0.3})[0] == 1
    with pytest.raises(ValueError):
        manipulation_bit(df, np.array([0.07]), cfg, None)


# ---------------------------------------------------------------- guard v2
from policy.receiver_guard import OutflowHoldConfig, run_guard_v2  # noqa: E402

HOLD = OutflowHoldConfig(watch_hours=72, window_hours=24, min_pass_through=0.6, min_amount=1000)
# (window 24 h here so the hand-made cases stay short; the shipped config uses 48 h)


def outs(rows):
    return pd.DataFrame(rows, columns=["account", "ts_minutes", "amount"])


def victims(n=4, account="M", amount=5000):
    return payments([(f"v{i}", account, 60.0 * i, amount, 1) for i in range(n)])


def test_watched_mule_passing_money_through_is_paused():
    pay, bits = victims()
    o = outs([("M", 250.0, 18000)])               # forwards ~90% of 20,000 soon after
    inc, out = run_guard_v2(pay, bits, o, GUARD, HOLD)
    assert inc["starts_watch"].sum() == 1 and inc["watched"].iloc[-1]
    assert out["watched"].iloc[0] and out["paused"].iloc[0]
    assert out["pass_through"].iloc[0] == pytest.approx(0.9)


def test_watched_account_that_keeps_its_money_is_never_paused():
    pay, bits = victims()
    o = outs([("M", 300.0, 2000), ("M", 3000.0, 1500)])   # small, slow spending
    _, out = run_guard_v2(pay, bits, o, GUARD, HOLD)
    assert not out["paused"].any()


def test_fast_honest_account_without_flags_is_never_paused():
    pay, bits = payments([(f"c{i}", "SHOP", 10.0 * i, 3000, 0) for i in range(6)])
    o = outs([("SHOP", 300.0, 17000)])           # sweeps everything to savings
    _, out = run_guard_v2(pay, bits, o, GUARD, HOLD)
    assert not out["watched"].iloc[0] and not out["paused"].iloc[0]


def test_small_transfers_and_expired_watch_are_not_paused():
    pay, bits = victims()
    o = outs([("M", 250.0, 900),                  # below min_amount
              ("M", 180.0 + 73 * 60, 18000)])     # after the 72 h watch ran out
    _, out = run_guard_v2(pay, bits, o, GUARD, HOLD)
    assert not out["paused"].any()
    assert not out["watched"].iloc[1]


def test_v2_ignores_labels_and_keeps_input_order():
    pay, bits = victims()
    o = outs([("M", 260.0, 9000), ("M", 250.0, 9000)])     # given out of time order
    a = run_guard_v2(pay.assign(kind="attack"), bits, o.assign(source="mule_hop"), GUARD, HOLD)
    b = run_guard_v2(pay, bits, o, GUARD, HOLD)
    assert a[0].equals(b[0]) and a[1].equals(b[1])
    assert list(a[1].index) == [0, 1]
    # row 1 happens first: 9,000 of 20,000 = 0.45 -> not paused; row 0 then reaches 0.9
    assert not a[1].loc[1, "paused"] and a[1].loc[0, "paused"]
