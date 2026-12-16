"""Train the risk model once and save it as a file the app can load.

    python -m baselines.train_risk_model                     # -> models/upi-risk-v3.joblib
    python -m baselines.train_risk_model --out models/x.joblib --quick

What it does
    1. Generates the TRAIN seeds of data v2 and fits the chosen candidate (histgb_monotonic).
    2. Uses the VALIDATION seeds to set the tier thresholds (see configs/model/risk_v3.yaml).
    3. Records the input range seen in training, so the app can spot unfamiliar payments.
    4. Saves the model + all of the above in one joblib file, and a readable .json next to it.
    5. Loads the file back and checks that it gives the same answers.

Test seeds are never used here. Joblib files run code when loaded: only load files you made.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import time
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator

from baselines.models_v2 import candidates, feature_frame, fit, predict_risk

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MODEL_CONFIG = ROOT / "configs" / "model" / "risk_v3.yaml"
FEATURE_SCHEMA_VERSION = 3   # 3: adds started_qr / started_link
TIERS = ("1", "2", "3")


class ModelConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    model_version: str = Field(min_length=1)
    candidate: str
    data_config: str
    tier_budgets: dict[str, float]
    rules_floor_from: int = Field(ge=0)
    input_range_percentiles: tuple[float, float]
    latency_budget_ms: float = Field(gt=0)

    @field_validator("tier_budgets")
    @classmethod
    def _budgets(cls, v):
        if set(v) != set(TIERS):
            raise ValueError(f"tier_budgets must define tiers {TIERS}")
        b = [v[t] for t in TIERS]
        if not all(0 < x < 1 for x in b) or not b[0] > b[1] > b[2]:
            raise ValueError("tier budgets must be in (0, 1) and shrink from tier 1 to 3")
        return v

    @field_validator("candidate")
    @classmethod
    def _known(cls, v):
        names = [c.name for c in candidates()]
        if v not in names:
            raise ValueError(f"unknown candidate {v!r}; choose one of {names}")
        return v


def load_model_config(path: str | Path = DEFAULT_MODEL_CONFIG) -> ModelConfig:
    return ModelConfig.model_validate(yaml.safe_load(Path(path).read_text(encoding="utf-8")))


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:16]


def tier_thresholds(honest_risk: np.ndarray, budgets: dict[str, float]) -> dict[str, float]:
    """Risk cut-offs so that each tier is reached by at most its budget of honest payments.
    Thresholds come out strictly increasing from tier 1 to tier 3."""
    g = np.sort(np.asarray(honest_risk, dtype=float))
    out: dict[str, float] = {}
    prev = -np.inf
    for t in TIERS:
        k = min(int(np.floor(len(g) * (1 - budgets[t]))), len(g) - 1)
        thr = g[k]
        if (g >= thr).mean() > budgets[t]:          # ties: step up to the next value
            above = g[g > thr]
            thr = above[0] if len(above) else np.nextafter(thr, np.inf)
        thr = max(float(thr), np.nextafter(prev, np.inf))
        out[t] = float(thr)
        prev = thr
    return out


def risk_to_tier(risk: np.ndarray, thresholds: dict[str, float]) -> np.ndarray:
    edges = np.array([thresholds[t] for t in TIERS])
    return np.array(["0", *TIERS], dtype=object)[np.searchsorted(edges, risk, side="right")]


def train_and_save(out: Path, mcfg: ModelConfig, quick: bool = False,
                   model_config_path: Path = DEFAULT_MODEL_CONFIG) -> dict[str, Any]:
    import joblib
    import sklearn

    from sim.generate_v2 import generate_v2, load_data_config

    t0 = time.time()
    data_path = ROOT / mcfg.data_config
    dcfg = load_data_config(data_path)
    rows = 8000 if quick else None
    tr_seeds = dcfg.seeds.train[:2] if quick else list(dcfg.seeds.train)
    train = pd.concat([generate_v2(dcfg, s, genuine_rows=rows) for s in tr_seeds],
                      ignore_index=True)
    val = pd.concat([generate_v2(dcfg, s, genuine_rows=rows) for s in dcfg.seeds.validation],
                    ignore_index=True)

    cand = next(c for c in candidates() if c.name == mcfg.candidate)
    model = fit(cand, train)

    val_risk = predict_risk(cand, model, val)
    honest = (val["kind"] == "legit").to_numpy()
    thresholds = tier_thresholds(val_risk[honest], mcfg.tier_budgets)
    val_tier = risk_to_tier(val_risk, thresholds)

    X = feature_frame(train, cand.features)
    lo_p, hi_p = mcfg.input_range_percentiles
    ranges = {f: [float(np.percentile(X[f], lo_p)), float(np.percentile(X[f], hi_p))]
              for f in cand.features}

    attack = ~honest
    summary = {
        "honest_share_by_tier": {t: float((val_tier[honest] == t).mean())
                                 for t in ("0", *TIERS)},
        "attacks_caught_tier1_plus": float((val_tier[attack] != "0").mean()),
        "attacks_blocked_tier3": float((val_tier[attack] == "3").mean()),
    }
    meta = {
        "model_version": mcfg.model_version,
        "candidate": cand.name,
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "features": list(cand.features),
        "sklearn_version": sklearn.__version__,
        "tier_thresholds": thresholds,
        "tier_budgets": dict(mcfg.tier_budgets),
        "rules_floor_from": mcfg.rules_floor_from,
        "latency_budget_ms": mcfg.latency_budget_ms,
        "input_ranges": ranges,
        "training_seeds": tr_seeds,
        "validation_seeds": list(dcfg.seeds.validation),
        "training_rows": len(train),
        "training_attack_rows": int((train["label"] == "attack").sum()),
        "data_config": mcfg.data_config,
        "data_config_sha256": _sha(data_path),
        "model_config_sha256": _sha(model_config_path),
        "quick": quick,
        "validation_summary": summary,
        "trained_seconds": round(time.time() - t0, 1),
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump({"model": model, **meta}, out)
    out.with_suffix(".json").write_text(json.dumps(meta, indent=2), encoding="utf-8")

    # load back and make sure it answers identically
    again = joblib.load(out)
    same = np.array_equal(predict_risk(cand, again["model"], val.head(2000)), val_risk[:2000])
    if not same:
        raise RuntimeError("saved model does not reproduce the trained model's answers")
    return meta


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, default=None,
                    help="output file (default models/<model_version>.joblib)")
    ap.add_argument("--config", type=Path, default=DEFAULT_MODEL_CONFIG)
    ap.add_argument("--quick", action="store_true", help="small data, for testing only")
    a = ap.parse_args(argv)
    mcfg = load_model_config(a.config)
    out = a.out or ROOT / "models" / f"{mcfg.model_version}.joblib"
    meta = train_and_save(out, mcfg, quick=a.quick, model_config_path=a.config)
    s = meta["validation_summary"]
    print(f"saved {out} and {out.with_suffix('.json').name}")
    print(f"  model {meta['candidate']}, scikit-learn {meta['sklearn_version']}, "
          f"{meta['training_rows']} training rows, {meta['trained_seconds']}s")
    print("  tier thresholds (risk):",
          {t: round(v, 4) for t, v in meta["tier_thresholds"].items()})
    print("  validation, honest payments by tier:",
          {t: f"{v:.2%}" for t, v in s["honest_share_by_tier"].items()})
    print(f"  validation, attacks getting any check: {s['attacks_caught_tier1_plus']:.1%}, "
          f"blocked: {s['attacks_blocked_tier3']:.1%}")


if __name__ == "__main__":
    main()
