import numpy as np
import pytest

from sim.generate_v2 import (
    ALL_COLUMNS,
    ATTACK_TYPES,
    generate_v2,
    load_data_config,
    split_v1,
)


@pytest.fixture(scope="module")
def cfg():
    return load_data_config(overrides={"sizes": {"genuine_rows": 20000}})


def test_same_seed_same_frame_and_different_seed_differs(cfg):
    a, b = generate_v2(cfg, 7), generate_v2(cfg, 7)
    assert a.equals(b)
    assert not a.equals(generate_v2(cfg, 8))
    assert list(a.columns) == ALL_COLUMNS


def test_sizes_and_attack_share(cfg):
    df = generate_v2(cfg, 1)
    n_att = (df["kind"] == "attack").sum()
    assert (df["kind"] == "legit").sum() == 20000
    assert n_att / len(df) == pytest.approx(cfg.sizes.attack_share, abs=1e-3)
    assert set(df.loc[df["kind"] == "attack", "attack_type"]) == set(ATTACK_TYPES)


def test_flags_are_derived_from_raw_numbers(cfg):
    df = generate_v2(cfg, 2)
    d = cfg.derive
    assert (df["new_device"] == (df["hours_since_device_change"] < d.new_device_hours)).all()
    assert (df["sim_change"] == (df["hours_since_sim_change"] < d.sim_change_hours)).all()
    assert (df["velocity"] == (df["txns_last_hour"] >= d.velocity_txns)).all()
    assert (df["far_location"] == (df["distance_km"] > d.far_location_km)).all()
    assert np.allclose(df["ratio"], df["amount"] / df["median"])
    assert df["amount"].max() <= cfg.max_amount
    assert df["hour"].between(0, 24).all()


def test_attack_stories_carry_their_signature(cfg):
    df = generate_v2(cfg, 3)
    att = df[df["kind"] == "attack"]
    rate = att.groupby("attack_type")[["sim_change", "remote", "is_collect"]].mean()
    assert rate.loc["simswap", "sim_change"] > 0.7
    assert rate.loc["screenshare", "remote"] > 0.6
    assert rate.loc["collect", "is_collect"] > 0.8
    stolen = att[att["attack_type"] == "stolen"]
    assert stolen["far_location"].mean() > 0.5
    assert not stolen["new_device"].any() or stolen["new_device"].mean() < 0.1


def test_hard_genuine_cases_exist(cfg):
    g = generate_v2(cfg, 4).query("kind == 'legit'")
    big_new = g[(g["ratio"] > 10) & g["new_payee"]]
    assert len(big_new) > 50          # genuine large payments to new payees exist
    assert g.loc[g["scenario"] == "new_phone", "new_device"].all()


def test_evasive_mode_keeps_immutable_signals_and_hides_the_rest(cfg):
    normal = generate_v2(cfg, 5).query("kind == 'attack'")
    ev = generate_v2(cfg, 5, evasive=True).query("kind == 'attack'")
    assert ev["evasive"].all()
    assert ev["ratio"].median() < normal["ratio"].median()
    assert (ev["fri"] == 0).all()
    simswap = ev[ev["attack_type"] == "simswap"]
    assert simswap["sim_change"].mean() > 0.7


def test_label_noise_only_touches_label_column(cfg):
    df = generate_v2(cfg, 6)
    noisy = df["kind"] != df["label"]
    assert 0 < noisy.sum() < 0.01 * len(df)


def test_split_v1_works_with_rule_engine(cfg):
    from common.config import load_config
    from policy.engine import score_frame

    legit, attacks = split_v1(generate_v2(cfg, 1))
    w = load_config().policy.weights.model_dump()
    assert score_frame(attacks, w).mean() > score_frame(legit, w).mean()


def test_bad_config_is_rejected():
    with pytest.raises(ValueError):
        load_data_config(overrides={"genuine": {"defaults": {"typo_feature": 0.1}}})
    with pytest.raises(ValueError):
        load_data_config(overrides={"seeds": {"test": [1]}})


def test_new_scam_stories_and_started_from(cfg):
    from sim.generate_v2 import STARTED_FROM
    df = generate_v2(cfg, 9)
    assert set(df["started_from"]) <= set(STARTED_FROM)
    att = df[df["kind"] == "attack"]
    assert (att.loc[att["attack_type"] == "qr_scam", "started_from"] == "qr").all()
    assert (att.loc[att["attack_type"] == "phishing_link", "started_from"] == "link").all()
    assert att.loc[att["attack_type"] == "fake_care", "on_call"].mean() > 0.6
    # honest people scan QR codes too, so QR must not be a fraud-only signal
    honest = df[df["kind"] == "legit"]
    assert (honest["started_from"] == "qr").mean() > 0.4
    assert (df.loc[df["scenario"] == "bill_link", "started_from"] == "link").all()


def test_attack_categories_follow_config(cfg):
    df = generate_v2(cfg, 10)
    att = df[df["kind"] == "attack"]
    assert set(att["attack_category"]) == {"takeover", "manipulation"}
    assert df.loc[df["kind"] == "legit", "attack_category"].isna().all()
    takeover = set(att.loc[att["attack_category"] == "takeover", "attack_type"])
    assert takeover == {"simswap", "stolen", "replay"}
    # RBI: most fraud is now manipulation (authorised push payment), not takeover
    assert (att["attack_category"] == "manipulation").mean() > 0.7


def test_every_payment_has_payer_payee_and_time(cfg):
    df = generate_v2(cfg, 11)
    assert df["payee_id"].str.match(r"^P\d{6}$").all()
    assert (df["payer_id"] >= 0).all()
    days = cfg.network.days
    assert df["ts_minutes"].between(0, days * 1440).all()
    # the timestamp's time of day matches the hour signal
    assert np.allclose((df["ts_minutes"] % 1440) / 60, df["hour"])


def test_mules_are_shared_by_several_victims_within_their_lifetime(cfg):
    df = generate_v2(cfg, 12)
    att = df[df["kind"] == "attack"]
    victims = att.groupby("payee_id")["payer_id"].nunique()
    assert victims.median() >= 3
    assert (att["ring_id"] >= 0).all()
    assert (df.loc[df["kind"] == "legit", "ring_id"] == -1).all()
    # one mule account only ever serves one scam type and one ring
    assert (att.groupby("payee_id")["attack_type"].nunique() == 1).all()
    assert (att.groupby("payee_id")["ring_id"].nunique() == 1).all()
    span_days = att.groupby("payee_id")["ts_minutes"].agg(lambda s: s.max() - s.min()) / 1440
    assert span_days.max() <= 6          # active a few days at most (config max 5, +1 rounding)


def test_receiving_account_facts_are_consistent(cfg):
    df = generate_v2(cfg, 13)
    per = df.groupby("payee_id")
    assert (per["payee_age_days"].nunique() == 1).all()
    assert (per["fri"].nunique() == 1).all()


def test_some_mules_also_receive_ordinary_payments(cfg):
    df = generate_v2(cfg, 13)
    mules = set(df.loc[df["kind"] == "attack", "payee_id"])
    kinds = df[df["payee_id"].isin(mules)].groupby("payee_id")["kind"].nunique()
    assert 0.1 < (kinds > 1).mean() < 0.5


def test_some_mules_are_rented_old_accounts(cfg):
    df = generate_v2(cfg, 14)
    mule_age = df[df["kind"] == "attack"].groupby("payee_id")["payee_age_days"].first()
    assert 0.15 < (mule_age > 365).mean() < 0.6


def test_busy_honest_shops_exist_but_are_not_absurd(cfg):
    df = generate_v2(cfg, 15)
    per_shop = df[df["kind"] == "legit"].groupby("payee_id").size()
    assert per_shop.max() > 50
    assert per_shop.max() < 0.05 * len(df)


def test_victims_report_late_or_never(cfg):
    df = generate_v2(cfg, 16)
    att = df[df["kind"] == "attack"]
    rate = att.groupby("attack_category")["reported"].mean()
    assert rate["takeover"] > rate["manipulation"]
    delay = att.groupby("attack_category")["report_delay_hours"].median()
    assert delay["manipulation"] > delay["takeover"]
    assert att.loc[~att["reported"], "report_delay_hours"].isna().all()
    assert (att.loc[att["reported"], "report_delay_hours"] > 0).all()
    honest = df[df["kind"] == "legit"]
    assert not honest["reported"].any()


def test_abusers_hit_a_busy_shop_in_a_short_window(cfg):
    df = generate_v2(cfg, 17)
    ab = df[df["scenario"] == cfg.abuse.scenario]
    assert len(ab) > 0
    assert (ab["kind"] == "legit").all() and ab["on_call"].mean() > 0.5
    for _, g in ab.groupby("payee_id"):
        assert g["ts_minutes"].max() - g["ts_minutes"].min() <= cfg.abuse.window_minutes
        assert g["payer_id"].nunique() >= 2
    # the targets are honest accounts that also receive ordinary payments
    targets = set(ab["payee_id"])
    honest = df[(df["kind"] == "legit") & (df["scenario"] != cfg.abuse.scenario)]
    assert targets <= set(honest["payee_id"])


def test_mules_forward_money_onward_then_cash_out(cfg):
    from sim.generate_v2 import generate_hops
    df = generate_v2(cfg, 18)
    hops = generate_hops(cfg, df, 18)
    assert hops.equals(generate_hops(cfg, df, 18))
    att_idx = set(df.index[df["kind"] == "attack"])
    assert set(hops["payment_index"]) == att_idx       # every scam payment moves on
    assert (hops["ts_minutes"] > hops["source_ts"]).all()
    assert hops["layer"].between(*cfg.hops.layers).all()
    # each payment's chain ends in a cash-out, and the amount only shrinks along the chain
    for _, chain in hops.groupby("payment_index"):
        chain = chain.sort_values("layer")
        assert chain["to_account"].iloc[-1] == "CASHOUT"
        assert chain["amount"].is_monotonic_decreasing
        assert chain["amount"].iloc[0] <= df.loc[chain["payment_index"].iloc[0], "amount"]


def test_label_columns_are_never_model_inputs():
    from baselines.models_v2 import FEATURES_LEGACY, FEATURES_V2
    leaks = {"kind", "label", "attack_type", "attack_category", "scenario", "evasive",
             "reported", "report_delay_hours", "ring_id", "payee_id", "payer_id", "u"}
    assert not leaks & set(FEATURES_V2) and not leaks & set(FEATURES_LEGACY)


def test_honest_lookalike_accounts_get_bursts_of_new_payers(cfg):
    df = generate_v2(cfg, 19)
    look = df[df["scenario"].isin(cfg.network.lookalike_scenarios)]
    assert (look["kind"] == "legit").all() and look["new_payee"].all()
    per = look.groupby("payee_id")
    assert per["payer_id"].nunique().median() >= 5
    span_days = per["ts_minutes"].agg(lambda s: s.max() - s.min()) / 1440
    assert span_days.max() <= 8
    # a real share of look-alike payers are on a call, like scam victims
    assert look.loc[look["scenario"] == "marketplace_buyer", "on_call"].mean() > 0.3


def test_honest_accounts_also_move_money_out_some_of_them_fast(cfg):
    from sim.generate_v2 import generate_hops, generate_outflows
    df = generate_v2(cfg, 20)
    out = generate_outflows(cfg, df, generate_hops(cfg, df, 20), 20)
    assert out.equals(generate_outflows(cfg, df, generate_hops(cfg, df, 20), 20))
    assert set(out["source"]) == {"mule_hop", "honest"}
    delay_h = (out["ts_minutes"].to_numpy()
               - df.loc[out["payment_index"], "ts_minutes"].to_numpy()) / 60
    honest_fast = (out["source"] == "honest").to_numpy() & (delay_h < 6)
    assert honest_fast.sum() > 100          # fast honest outflows exist: the test is not easy
    # some mules are patient (first hop after 6+ hours)
    mule = (out["source"] == "mule_hop").to_numpy()
    assert (delay_h[mule] > 6).mean() > 0.05
    assert (out["amount"] > 0).all()
