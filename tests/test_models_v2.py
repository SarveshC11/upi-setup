import numpy as np
import pytest

pytest.importorskip("sklearn")

from baselines.models_v2 import (  # noqa: E402
    FEATURES_V2,
    MONOTONIC,
    candidates,
    feature_frame,
    fit,
    predict_risk,
)
from eval.benchmark_models import (  # noqa: E402
    monotonic_violations,
    preset_frame,
    threshold_for_budget,
)
from sim.generate_v2 import generate_v2, load_data_config  # noqa: E402


@pytest.fixture(scope="module")
def data():
    cfg = load_data_config(overrides={"sizes": {"genuine_rows": 15000}})
    return cfg, generate_v2(cfg, 1), generate_v2(cfg, 11)


def test_feature_frame_is_finite_and_ordered(data):
    _, train, _ = data
    X = feature_frame(train)
    assert list(X.columns) == FEATURES_V2
    assert np.isfinite(X.to_numpy()).all()
    assert set(FEATURES_V2) <= set(MONOTONIC)


def test_monotonic_model_never_lowers_risk_when_a_signal_turns_on(data):
    cfg, train, val = data
    cand = next(c for c in candidates() if c.name == "histgb_monotonic")
    model = fit(cand, train)
    sample = val.sample(500, random_state=0).reset_index(drop=True)
    rate = monotonic_violations(lambda d: predict_risk(cand, model, d), sample, cfg.derive)
    assert rate == 0


def test_monotonic_model_ranks_attack_presets_above_genuine_ones(data):
    cfg, train, _ = data
    cand = next(c for c in candidates() if c.name == "histgb_monotonic")
    model = fit(cand, train)
    pf = preset_frame(cfg.derive)
    risk = predict_risk(cand, model, pf)
    stolen = risk[(pf["preset"] == "Stolen phone").to_numpy()][0]
    chai = risk[(pf["preset"] == "Chai stall").to_numpy()][0]
    assert stolen > 0.5 > chai


def test_threshold_respects_budget_even_with_tied_scores():
    risk = np.array([0.0] * 90 + [0.5] * 8 + [0.9] * 2)
    y = np.zeros(100, dtype=bool)
    thr = threshold_for_budget(risk, y, 0.05)
    assert (risk >= thr).mean() <= 0.05


def _systems(rows):
    import pandas as pd
    return pd.DataFrame(rows, columns=["system", "base_model", "floor_from",
                                       "val_avg_precision", "monotonic_violation_rate"]
                        ).set_index("system")


def test_winner_is_best_never_lowers_risk_system_even_if_another_is_more_accurate():
    from eval.benchmark_models import choose_winner
    systems = _systems([
        ("histgb + floor 70", "histgb", 70, 0.946, 0.21),
        ("histgb_monotonic + floor 70", "histgb_monotonic", 70, 0.924, 0.0),
        ("xgboost_monotonic + floor 70", "xgboost_monotonic", 70, 0.921, 0.0),
        ("legacy + floor 70", "legacy", 70, 0.990, 0.0),   # not eligible (old features)
    ])
    pick = choose_winner(systems, ["histgb", "histgb_monotonic", "xgboost_monotonic"])
    assert pick["base_model"] == "histgb_monotonic"
    assert pick["floor_from"] == 70
    assert pick["best_overall"] == "legacy + floor 70"
    assert pick["rule"] == "best never-lowers-risk system"


def test_winner_falls_back_with_a_warning_when_no_monotonic_model_ran():
    from eval.benchmark_models import choose_winner
    systems = _systems([("histgb + floor 70", "histgb", 70, 0.946, 0.21)])
    pick = choose_winner(systems, ["histgb"])
    assert pick["base_model"] == "histgb"
    assert pick["rule"].startswith("WARNING")


def test_tie_goes_to_the_model_that_needs_no_extra_library():
    from eval.benchmark_models import choose_winner
    systems = _systems([
        ("lightgbm_monotonic + floor 70", "lightgbm_monotonic", 70, 0.825, 0.0),
        ("histgb_monotonic + floor 70", "histgb_monotonic", 70, 0.819, 0.0),
        ("histgb + floor 70", "histgb", 70, 0.85, 0.2),
    ])
    pick = choose_winner(systems, ["lightgbm_monotonic", "histgb_monotonic", "histgb"])
    assert pick["base_model"] == "histgb_monotonic" and "tie" in pick["rule"]
    # outside the tolerance the more accurate model wins
    systems.loc["histgb_monotonic + floor 70", "val_avg_precision"] = 0.80
    pick = choose_winner(systems, ["lightgbm_monotonic", "histgb_monotonic", "histgb"])
    assert pick["base_model"] == "lightgbm_monotonic"
