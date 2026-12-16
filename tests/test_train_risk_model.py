import json

import numpy as np
import pytest

pytest.importorskip("sklearn")

from baselines.train_risk_model import (  # noqa: E402
    ModelConfig,
    load_model_config,
    risk_to_tier,
    tier_thresholds,
    train_and_save,
)


@pytest.fixture(scope="module")
def saved(tmp_path_factory):
    out = tmp_path_factory.mktemp("models") / "test-model.joblib"
    meta = train_and_save(out, load_model_config(), quick=True)
    return out, meta


def test_shipped_model_config_is_valid():
    cfg = load_model_config()
    assert cfg.candidate == "histgb_monotonic"
    assert cfg.tier_budgets["1"] > cfg.tier_budgets["2"] > cfg.tier_budgets["3"]


def test_saves_model_and_readable_metadata(saved):
    import joblib
    out, meta = saved
    art = joblib.load(out)
    assert callable(art["model"].predict_proba)
    assert art["model_version"] == "upi-risk-v3"
    assert art["feature_schema_version"] == 2
    assert art["features"] == meta["features"]
    side = json.loads(out.with_suffix(".json").read_text())
    assert side["tier_thresholds"] == meta["tier_thresholds"]
    assert "model" not in side


def test_thresholds_increase_and_respect_honest_budgets(saved):
    _, meta = saved
    t = meta["tier_thresholds"]
    assert t["1"] < t["2"] < t["3"]
    share = meta["validation_summary"]["honest_share_by_tier"]
    assert share["3"] <= 0.002 + 1e-9
    assert share["2"] + share["3"] <= 0.01 + 1e-9
    assert 1 - share["0"] <= 0.05 + 1e-9


def test_input_ranges_cover_every_feature(saved):
    _, meta = saved
    assert set(meta["input_ranges"]) == set(meta["features"])
    assert all(lo <= hi for lo, hi in meta["input_ranges"].values())


def test_tier_helpers_with_ties():
    honest = np.array([0.0] * 900 + [0.1] * 80 + [0.5] * 15 + [0.9] * 5)
    t = tier_thresholds(honest, {"1": 0.05, "2": 0.01, "3": 0.002})
    assert t["1"] < t["2"] < t["3"]
    tiers = risk_to_tier(honest, t)
    assert (tiers != "0").mean() <= 0.05
    assert list(risk_to_tier(np.array([0.0, 1.0]), t)) == ["0", "3"]


def test_bad_model_config_is_rejected():
    base = load_model_config().model_dump()
    with pytest.raises(ValueError):
        ModelConfig.model_validate({**base, "candidate": "not_a_model"})
    with pytest.raises(ValueError):
        ModelConfig.model_validate({**base, "tier_budgets": {"1": 0.01, "2": 0.05, "3": 0.1}})
