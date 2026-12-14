import pandas as pd
import pytest


def test_high_value_new_payee_training_examples_are_reproducible_and_balanced():
    pytest.importorskip("sklearn")
    from baselines.ml_baseline import high_value_new_payee_examples
    from common.config import load_config

    cfg = load_config()
    a = high_value_new_payee_examples(cfg, 23)
    b = high_value_new_payee_examples(cfg, 23)

    assert a.equals(b)
    assert len(a) == cfg.ml_training.high_value_new_payee_rows_per_seed
    assert (a["kind"] == "attack").mean() == pytest.approx(
        cfg.ml_training.high_value_new_payee_attack_share
    )
    assert a["new_payee"].all()
    assert a["ratio"].between(
        cfg.ml_training.high_value_new_payee_min_ratio,
        cfg.ml_training.high_value_new_payee_max_ratio,
    ).all()


def test_trained_model_flags_high_value_new_payee_case_as_likely_attack():
    pytest.importorskip("sklearn")
    from baselines.ml_baseline import features, train_ml
    from common.config import load_config, with_overrides

    cfg = with_overrides(load_config(), {
        "sizes": {"n_users": 50, "payments_per_user": 10, "attacks_per_type": 20},
        "ml_training": {"high_value_new_payee_rows_per_seed": 3000},
    })
    scorer = train_ml(cfg, [23])
    payment = pd.DataFrame([{
        "ratio": 180.0,
        "new_device": False,
        "network": "home",
        "new_payee": True,
        "velocity": False,
        "sim_change": False,
        "remote": False,
        "far_location": False,
        "fri": 0,
    }])

    probability = scorer.model.predict_proba(features(payment))[0, 1]
    assert probability > 0.5
    assert scorer.score_df(payment)[0] >= 50
