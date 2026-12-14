"""Optional ML baseline (owner: Person 3).

A gradient-boosted classifier on the same signals. Its attack probability is turned into a
0..100 score and then into tiers with the same thresholds and strictness shift as the engine,
so it draws its own trade-off curve instead of sitting at one arbitrary point.

Caveat: it is trained on synthetic attack labels and an explicit high-value new-payee stress
set. Treat its probabilities as synthetic assumptions, not as real-world fraud rates.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier

from sim.generate import COLUMNS, generate
from sim.rng import make_side_rng

BASE_THRESHOLDS = (20, 50, 70)


def features(df: pd.DataFrame) -> np.ndarray:
    net = df["network"].to_numpy()
    return np.column_stack([
        np.log(np.clip(df["ratio"].to_numpy(dtype=float), 1e-3, None)),
        df["new_device"].to_numpy(dtype=float),
        (net == "mobile").astype(float),
        (net == "public").astype(float),
        df["new_payee"].to_numpy(dtype=float),
        df["velocity"].to_numpy(dtype=float),
        df["sim_change"].to_numpy(dtype=float),
        df["remote"].to_numpy(dtype=float),
        df["far_location"].to_numpy(dtype=float),
        df["fri"].to_numpy(dtype=float),
    ])


class MLScorer:
    def __init__(self, model):
        self.model = model

    def score_df(self, df: pd.DataFrame) -> np.ndarray:
        p = self.model.predict_proba(features(df))[:, 1]
        return np.rint(100 * p).astype(int)


def train_ml(cfg, seeds) -> MLScorer:
    """Train on generated data from `seeds` (use cfg.seeds.tune, never the report seeds)."""
    frames = []
    for s in seeds:
        legit, attacks = generate(cfg, s)
        frames += [legit, attacks, high_value_new_payee_examples(cfg, s)]
    data = pd.concat(frames, ignore_index=True)
    y = (data["kind"] == "attack").to_numpy()
    model = HistGradientBoostingClassifier(max_iter=100, learning_rate=0.1, random_state=0)
    model.fit(features(data), y)
    return MLScorer(model)


def high_value_new_payee_examples(cfg, seed: int) -> pd.DataFrame:
    """Create training-only cases for the configured high-value new-payee assumption."""
    spec = cfg.ml_training
    n = spec.high_value_new_payee_rows_per_seed
    n_attack = min(n - 1, max(1, round(n * spec.high_value_new_payee_attack_share)))
    labels = np.array(["attack"] * n_attack + ["legit"] * (n - n_attack), dtype=object)
    rng = make_side_rng(seed, 3)
    rng.shuffle(labels)
    ratio = np.exp(rng.uniform(
        np.log(spec.high_value_new_payee_min_ratio),
        np.log(spec.high_value_new_payee_max_ratio),
        n,
    ))
    median = np.full(n, 250, dtype=int)
    attack_type = np.full(n, None, dtype=object)
    attack_type[labels == "attack"] = "stolen"
    df = pd.DataFrame({
        "kind": labels,
        "attack_type": attack_type,
        "median": median,
        "ratio": ratio,
        "amount": np.maximum(1, np.rint(median * ratio)).astype(int),
        "new_device": np.zeros(n, dtype=bool),
        "network": np.full(n, "home", dtype=object),
        "new_payee": np.ones(n, dtype=bool),
        "velocity": np.zeros(n, dtype=bool),
        "sim_change": np.zeros(n, dtype=bool),
        "remote": np.zeros(n, dtype=bool),
        "far_location": np.zeros(n, dtype=bool),
        "fri": np.zeros(n, dtype=int),
        "u": rng.random(n),
    })
    return df[COLUMNS]


def make_ml_engine(scorer: MLScorer, shift: int = 0, thresholds=BASE_THRESHOLDS):
    t1, t2, t3 = (b + shift for b in thresholds)

    def policy(df: pd.DataFrame) -> pd.Series:
        s = scorer.score_df(df)
        return pd.Series(np.select([s >= t3, s >= t2, s >= t1], ["3", "2", "1"], default="0"),
                         index=df.index)

    return policy
