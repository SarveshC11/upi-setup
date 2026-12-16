"""Candidate risk models for data v2 (benchmark only; the live service is unchanged).

Every candidate predicts P(attack) for one payment from the same feature matrix. Tiers are
NOT learned: they are a business choice made later by thresholding the risk on validation
seeds (see eval/benchmark_models.py).

Feature sets
    FEATURES_V2      all v2 signals (what the new system would use)
    FEATURES_LEGACY  the ten v1 signals only, to measure what the new signals add

MONOTONIC gives each v2 feature's allowed direction: +1 "more of this can only raise risk",
-1 "more of this can only lower risk", 0 "no constraint". Monotonic models obey it, so
switching a risk signal on can never lower their score.
"""
from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

import numpy as np
import pandas as pd

FEATURES_V2: list[str] = [
    "log_ratio", "log_amount", "net_not_home", "net_public", "new_payee", "fri",
    "txns_last_hour", "log_hours_since_sim_change", "log_hours_since_device_change",
    "remote", "on_call", "is_collect", "rooted", "failed_pin_24h", "log_distance_km",
    "log_payee_age_days", "log_account_age_days", "hour_sin", "hour_cos",
    "started_qr", "started_link",
]
FEATURES_LEGACY: list[str] = [
    "log_ratio", "new_device", "net_not_home", "net_public", "new_payee", "velocity",
    "sim_change", "remote", "far_location", "fri",
]
MONOTONIC: dict[str, int] = {
    "log_ratio": 1, "log_amount": 1, "net_not_home": 1, "net_public": 1, "net_mobile": 1,
    "new_payee": 1,
    "fri": 1, "txns_last_hour": 1, "log_hours_since_sim_change": -1,
    "log_hours_since_device_change": -1, "remote": 1, "on_call": 1, "is_collect": 1,
    "rooted": 1, "failed_pin_24h": 1, "log_distance_km": 1, "log_payee_age_days": -1,
    "log_account_age_days": 0, "hour_sin": 0, "hour_cos": 0,
    # QR is how most honest shop payments start, so no direction is forced; a payment opened
    # from a link can only add risk.
    "started_qr": 0, "started_link": 1,
    # legacy-only flags
    "new_device": 1, "velocity": 1, "sim_change": 1, "far_location": 1,
}

# Plain-language names for explanations and reports.
FEATURE_LABELS: dict[str, str] = {
    "log_ratio": "Amount vs. user's usual", "log_amount": "Payment amount",
    "net_not_home": "Not on home network", "net_mobile": "Mobile network",
    "net_public": "Public Wi-Fi", "new_payee": "New payee",
    "fri": "Payee risk (FRI)", "txns_last_hour": "Payments in last hour",
    "log_hours_since_sim_change": "Recent SIM change",
    "log_hours_since_device_change": "Recent device change", "remote": "Remote-access app",
    "on_call": "On a call while paying", "is_collect": "Collect request",
    "rooted": "Rooted / emulator device", "failed_pin_24h": "Failed PINs (24 h)",
    "log_distance_km": "Distance from usual place", "log_payee_age_days": "Payee account age",
    "log_account_age_days": "Payer account age", "hour_sin": "Time of day",
    "hour_cos": "Time of day", "started_qr": "Started from a QR scan",
    "started_link": "Opened from a payment link", "new_device": "New device",
    "velocity": "Rapid payments",
    "sim_change": "Recent SIM change", "far_location": "Far from usual place",
}


def feature_frame(df: pd.DataFrame, names: list[str] = FEATURES_V2) -> pd.DataFrame:
    """Numeric model inputs, columns in `names` order. Works on v2 frames (and on v1 frames
    for FEATURES_LEGACY)."""
    net = df["network"].to_numpy()
    out: dict[str, np.ndarray] = {}
    for f in names:
        if f == "log_ratio":
            v = np.log(np.clip(df["ratio"].to_numpy(float), 1e-3, None))
        elif f == "log_amount":
            v = np.log1p(df["amount"].to_numpy(float))
        elif f == "net_not_home":   # home < mobile < public, encoded so it stays monotonic
            v = (net != "home").astype(float)
        elif f == "net_mobile":
            v = (net == "mobile").astype(float)
        elif f == "net_public":
            v = (net == "public").astype(float)
        elif f == "started_qr":
            v = (df["started_from"].to_numpy() == "qr").astype(float)
        elif f == "started_link":
            v = (df["started_from"].to_numpy() == "link").astype(float)
        elif f == "hour_sin":
            v = np.sin(2 * np.pi * df["hour"].to_numpy(float) / 24)
        elif f == "hour_cos":
            v = np.cos(2 * np.pi * df["hour"].to_numpy(float) / 24)
        elif f.startswith("log_"):
            v = np.log1p(np.clip(df[f[4:]].to_numpy(float), 0, None))
        else:
            v = df[f].to_numpy(float)
        out[f] = v
    return pd.DataFrame(out, index=df.index)


def monotonic_vector(names: list[str]) -> list[int]:
    return [MONOTONIC[f] for f in names]


@dataclass
class Candidate:
    """A model in the benchmark. `build(names)` returns an unfitted estimator."""
    name: str
    build: Callable[[list[str]], object]
    features: list[str]
    supervised: bool = True
    note: str = ""


def _logreg(names):
    from sklearn.linear_model import LogisticRegression
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import StandardScaler
    return make_pipeline(StandardScaler(), LogisticRegression(C=1.0, max_iter=3000))


def _random_forest(names):
    from sklearn.ensemble import RandomForestClassifier
    # max_samples=0.5 halves fit time on large data with little accuracy cost
    return RandomForestClassifier(n_estimators=300, min_samples_leaf=3, max_samples=0.5,
                                  n_jobs=-1, random_state=0)


def _histgb(names, monotonic=False):
    from sklearn.ensemble import HistGradientBoostingClassifier
    return HistGradientBoostingClassifier(
        max_iter=300, learning_rate=0.05, max_leaf_nodes=31, l2_regularization=1.0,
        monotonic_cst=monotonic_vector(names) if monotonic else None, random_state=0)


def _lightgbm(names, monotonic=False):
    from lightgbm import LGBMClassifier
    return LGBMClassifier(
        n_estimators=400, learning_rate=0.05, num_leaves=31, min_child_samples=20,
        subsample=0.8, subsample_freq=1, colsample_bytree=0.9, reg_lambda=1.0,
        monotone_constraints=monotonic_vector(names) if monotonic else None,
        random_state=0, n_jobs=-1, verbose=-1)


def _xgboost(names, monotonic=False):
    from xgboost import XGBClassifier
    return XGBClassifier(
        n_estimators=400, learning_rate=0.05, max_depth=6, subsample=0.8,
        colsample_bytree=0.9, reg_lambda=1.0, tree_method="hist", random_state=0, n_jobs=-1,
        monotone_constraints=tuple(monotonic_vector(names)) if monotonic else None,
        eval_metric="logloss")


def _isolation_forest(names):
    from sklearn.ensemble import IsolationForest
    return IsolationForest(n_estimators=300, contamination="auto", random_state=0, n_jobs=-1)


def _installed(module: str) -> bool:
    import importlib.util
    return importlib.util.find_spec(module) is not None


def candidates() -> list[Candidate]:
    """All benchmark candidates. LightGBM / XGBoost ones are skipped if not installed
    (pip install -e ".[ml,bench]")."""
    v2, legacy = FEATURES_V2, FEATURES_LEGACY
    found = [
        Candidate("logistic_regression", _logreg, v2, note="linear, fully explainable"),
        Candidate("random_forest", _random_forest, v2),
        Candidate("histgb", _histgb, v2, note="current model type, new data"),
        Candidate("histgb_monotonic", lambda n: _histgb(n, True), v2),
        Candidate("lightgbm", _lightgbm, v2),
        Candidate("lightgbm_monotonic", lambda n: _lightgbm(n, True), v2),
        Candidate("xgboost", _xgboost, v2),
        Candidate("xgboost_monotonic", lambda n: _xgboost(n, True), v2),
        Candidate("histgb_monotonic_legacy10", lambda n: _histgb(n, True), legacy,
                  note="same model, only the 10 old signals"),
        Candidate("isolation_forest", _isolation_forest, v2, supervised=False,
                  note="unsupervised; trained on genuine rows only"),
    ]
    need = {"lightgbm": "lightgbm", "xgboost": "xgboost"}
    return [c for c in found
            if not any(c.name.startswith(k) and not _installed(m) for k, m in need.items())]


def fit(candidate: Candidate, train: pd.DataFrame):
    """Fit on a v2 training frame. Supervised models use the noisy `label` column."""
    X = feature_frame(train, candidate.features)
    model = candidate.build(candidate.features)
    if candidate.supervised:
        model.fit(X, (train["label"] == "attack").to_numpy().astype(int))
    else:
        model.fit(X[(train["label"] == "legit").to_numpy()])
    return model


def predict_risk(candidate: Candidate, model, df: pd.DataFrame) -> np.ndarray:
    """Risk in [0, 1] (higher = riskier). For the unsupervised model this is a rescaled
    anomaly score, comparable for ranking but not a probability."""
    X = feature_frame(df, candidate.features)
    if candidate.supervised:
        return model.predict_proba(X)[:, 1]
    s = -model.score_samples(X)              # larger = more anomalous, roughly 0.3..0.8
    return np.clip((s - 0.3) / 0.5, 0, 1)
