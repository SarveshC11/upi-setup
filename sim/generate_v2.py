"""Scenario-based synthetic payment generator (data v2).

Each row is drawn from one scenario (a genuine story such as "rent to a known payee" or an
attack story such as "SIM swap"), so signals are correlated the way they would be in a real
incident. All numbers come from configs/data/v2.yaml.

    cfg = load_data_config()                      # configs/data/v2.yaml
    df = generate_v2(cfg, seed=1)                 # one frame, genuine + attack rows
    df = generate_v2(cfg, seed=101, evasive=True) # every attack uses the evasive overrides

The frame keeps every column of the v1 A3 format (so policy.engine.score_frame works on it
unchanged) and adds the v2 columns listed in V2_COLUMNS, plus who paid whom and when
(NETWORK_COLUMNS: payer_id, payee_id, ring_id for attacks, ts_minutes).

Determinism: the same config and seed give the same frame. Separate salted RNG streams are
used for evasive choices, label noise and the outcome draw `u`, so changing one of those does
not shift the main stream.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from sim.rng import make_rng, make_side_rng

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATA_CONFIG = ROOT / "configs" / "data" / "v2.yaml"

NETWORKS = ("home", "mobile", "public")
STARTED_FROM = ("manual", "qr", "link")   # how the payer started the payment
ATTACK_TYPES = (
    "simswap", "stolen", "replay",                                   # account takeover
    "screenshare", "collect", "qr_scam", "fake_care", "phishing_link",  # manipulation scams
)
ATTACK_CATEGORIES = ("takeover", "manipulation")

NETWORK_COLUMNS = ["payer_id", "payee_id", "ring_id", "ts_minutes"]
V1_COLUMNS = [
    "kind", "attack_type", "median", "ratio", "amount", "new_device", "network", "new_payee",
    "velocity", "sim_change", "remote", "far_location", "fri", "u",
]
V2_COLUMNS = [
    "hour", "hours_since_sim_change", "hours_since_device_change", "txns_last_hour",
    "payee_age_days", "account_age_days", "is_collect", "on_call", "rooted",
    "failed_pin_24h", "distance_km", "started_from",
]
# reported / report_delay_hours: when the victim complains (labels for simulating today's
# complaint-driven freezes; never model inputs).
META_COLUMNS = ["attack_category", "scenario", "evasive", "label", "reported",
                "report_delay_hours"]
ALL_COLUMNS = NETWORK_COLUMNS + V1_COLUMNS + V2_COLUMNS + META_COLUMNS

# Raw features a scenario may describe. `remote`, `on_call` and `rooted` are the TRUE events;
# the generator then hides some of them according to `coverage`.
FEATURE_KEYS = {
    "ratio", "new_payee", "network", "hour", "hours_since_sim_change",
    "hours_since_device_change", "txns_last_hour", "payee_age_days", "account_age_days",
    "is_collect", "on_call", "remote", "rooted", "failed_pin_24h", "distance_km", "fri",
    "started_from",
}
BOOL_KEYS = {"new_payee", "is_collect", "on_call", "remote", "rooted"}
INT_KEYS = {"txns_last_hour", "failed_pin_24h"}
_NUMERIC_FORMS = {"lognormal", "loguniform", "uniform", "normal", "poisson", "recent"}
_CATEGORICAL = {"network": NETWORKS, "started_from": STARTED_FROM}


# ---------------------------------------------------------------- config models
class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Sizes(_Strict):
    genuine_rows: int = Field(gt=0)
    attack_share: float = Field(gt=0, lt=0.5)
    n_users: int = Field(gt=0)


class Seeds(_Strict):
    train: list[int]
    validation: list[int]
    test: list[int]
    guard_validation: list[int]       # periods for tuning layer 2 (may include validation)

    @model_validator(mode="after")
    def _disjoint(self):
        a, b, c = set(self.train), set(self.validation), set(self.test)
        if a & b or a & c or b & c:
            raise ValueError("train, validation and test seeds must not overlap")
        if set(self.guard_validation) & (a | c):
            raise ValueError("guard_validation seeds must not overlap train or test seeds")
        return self


class Derive(_Strict):
    new_device_hours: float = Field(gt=0)
    sim_change_hours: float = Field(gt=0)
    velocity_txns: int = Field(gt=0)
    far_location_km: float = Field(gt=0)
    no_event_hours: float = Field(gt=0)


class Coverage(_Strict):
    sim_change: float = Field(ge=0, le=1)
    remote: float = Field(ge=0, le=1)
    on_call: float = Field(ge=0, le=1)
    rooted: float = Field(ge=0, le=1)


class Network(_Strict):
    days: int = Field(gt=0)
    genuine_payees: int = Field(gt=0)
    payee_popularity: float = Field(gt=0)
    victims_per_mule: dict[str, Any]
    mule_active_days: dict[str, Any]
    mules_per_ring: tuple[int, int]
    rented_aged_mule_share: float = Field(ge=0, le=1)
    aged_mule_payee_age_days: dict[str, Any]
    mixed_use_mule_share: float = Field(ge=0, le=1)
    honest_payments_per_mixed_mule: dict[str, Any]
    lookalike_scenarios: list[str]
    payers_per_lookalike: dict[str, Any]
    lookalike_active_days: dict[str, Any]

    @field_validator("victims_per_mule", "mule_active_days", "aged_mule_payee_age_days",
                     "honest_payments_per_mixed_mule", "payers_per_lookalike",
                     "lookalike_active_days")
    @classmethod
    def _numeric(cls, v, info):
        _check_spec(info.field_name, v)
        return v

    @field_validator("mules_per_ring")
    @classmethod
    def _range(cls, v):
        if not 1 <= v[0] <= v[1]:
            raise ValueError("mules_per_ring must be [low, high] with 1 <= low <= high")
        return v


class ReportSpec(_Strict):
    report_prob: float = Field(ge=0, le=1)
    delay_hours: dict[str, Any]

    @field_validator("delay_hours")
    @classmethod
    def _numeric(cls, v):
        _check_spec("delay_hours", v)
        return v


class Reporting(_Strict):
    takeover: ReportSpec
    manipulation: ReportSpec


class Hops(_Strict):
    forward_share: dict[str, Any]
    delay_minutes: dict[str, Any]
    layers: tuple[int, int]
    next_accounts_per_mule: tuple[int, int]
    slow_mule_share: float = Field(ge=0, le=1)
    slow_first_hop_minutes: dict[str, Any]

    @field_validator("forward_share", "delay_minutes", "slow_first_hop_minutes")
    @classmethod
    def _numeric(cls, v, info):
        _check_spec(info.field_name, v)
        return v

    @field_validator("layers", "next_accounts_per_mule")
    @classmethod
    def _range(cls, v):
        if not 1 <= v[0] <= v[1]:
            raise ValueError("ranges must be [low, high] with 1 <= low <= high")
        return v


OUTFLOW_PROFILES = ("keeper", "sweeper", "fast_payer", "bulk_transfer")


class OutflowProfile(_Strict):
    prob: float = Field(ge=0, le=1)
    share: dict[str, Any]
    delay_minutes: dict[str, Any]

    @field_validator("share", "delay_minutes")
    @classmethod
    def _numeric(cls, v, info):
        _check_spec(info.field_name, v)
        return v


class HonestOutflows(_Strict):
    profiles: dict[str, OutflowProfile]
    mix: dict[str, dict[str, float]]

    @model_validator(mode="after")
    def _check(self):
        if set(self.profiles) != set(OUTFLOW_PROFILES):
            raise ValueError(f"honest_outflows.profiles must be exactly {OUTFLOW_PROFILES}")
        if "ordinary" not in self.mix:
            raise ValueError("honest_outflows.mix needs an 'ordinary' entry")
        for k, m in self.mix.items():
            if set(m) != set(OUTFLOW_PROFILES) or abs(sum(m.values()) - 1) > 1e-6:
                raise ValueError(f"honest_outflows.mix.{k} must give all profiles, summing to 1")
        return self


class Abuse(_Strict):
    scenario: str
    payers_per_campaign: int = Field(gt=0)
    window_minutes: float = Field(gt=0)
    target_top_payees: int = Field(gt=0)


class LabelNoise(_Strict):
    attack_unreported: float = Field(ge=0, lt=1)
    genuine_disputed: float = Field(ge=0, lt=1)


def _check_features(features: dict[str, Any]) -> dict[str, Any]:
    unknown = set(features) - FEATURE_KEYS
    if unknown:
        raise ValueError(f"unknown feature(s): {sorted(unknown)}")
    for key, spec in features.items():
        _check_spec(key, spec)
    return features


def _check_spec(key: str, spec: Any) -> None:
    if key in _CATEGORICAL:
        names = _CATEGORICAL[key]
        if not isinstance(spec, dict) or set(spec) != set(names):
            raise ValueError(f"{key} must give probabilities for {names}")
        return
    if key == "fri":
        if not isinstance(spec, list) or len(spec) != 4:
            raise ValueError("fri must be a list of 4 probabilities")
        return
    if isinstance(spec, bool) or not isinstance(spec, (int, float, dict)):
        raise ValueError(f"{key}: unsupported spec {spec!r}")
    if isinstance(spec, (int, float)):
        if not 0 <= spec <= 1:
            raise ValueError(f"{key}: probability must be in [0, 1]")
        return
    forms = set(spec) & _NUMERIC_FORMS
    if len(forms) != 1:
        raise ValueError(f"{key}: give exactly one of {sorted(_NUMERIC_FORMS)}")
    allowed = forms | {"clip", "add", "range", "none"}
    if set(spec) - allowed:
        raise ValueError(f"{key}: unexpected keys {sorted(set(spec) - allowed)}")


class Scenario(_Strict):
    weight: float = Field(gt=0)
    features: dict[str, Any] = Field(default_factory=dict)
    immutable: list[str] = Field(default_factory=list)
    category: str | None = None          # attacks only: "takeover" or "manipulation"

    @field_validator("features")
    @classmethod
    def _features(cls, v):
        return _check_features(v)

    @model_validator(mode="after")
    def _immutable_known(self):
        if set(self.immutable) - FEATURE_KEYS:
            raise ValueError(f"unknown immutable feature(s): {self.immutable}")
        return self


class Side(_Strict):
    defaults: dict[str, Any]

    @field_validator("defaults")
    @classmethod
    def _full(cls, v):
        _check_features(v)
        missing = FEATURE_KEYS - set(v)
        if missing:
            raise ValueError(f"defaults must define every feature; missing {sorted(missing)}")
        return v


class GenuineSide(Side):
    scenarios: dict[str, Scenario]


class AttackSide(Side):
    types: dict[str, Scenario]

    @field_validator("types")
    @classmethod
    def _known(cls, v):
        if set(v) != set(ATTACK_TYPES):
            raise ValueError(f"attack types must be exactly {ATTACK_TYPES}")
        bad = [k for k, s in v.items() if s.category not in ATTACK_CATEGORIES]
        if bad:
            raise ValueError(f"attack types {bad} need a category from {ATTACK_CATEGORIES}")
        return v


class Evasive(_Strict):
    share_in_normal_data: float = Field(ge=0, le=1)
    overrides: dict[str, Any]

    @field_validator("overrides")
    @classmethod
    def _overrides(cls, v):
        return _check_features(v)


class DataConfig(_Strict):
    version: int
    sizes: Sizes
    seeds: Seeds
    users: dict[str, Any]
    max_amount: float = Field(gt=0)
    network: Network
    reporting: Reporting
    hops: Hops
    honest_outflows: HonestOutflows
    abuse: Abuse
    derive: Derive
    coverage: Coverage
    label_noise: LabelNoise
    evasive: Evasive
    genuine: GenuineSide
    attacks: AttackSide

    @model_validator(mode="after")
    def _special_scenarios_exist(self):
        if self.abuse.scenario not in self.genuine.scenarios:
            raise ValueError(f"abuse.scenario {self.abuse.scenario!r} is not a genuine scenario")
        missing = set(self.network.lookalike_scenarios) - set(self.genuine.scenarios)
        if missing:
            raise ValueError(f"lookalike_scenarios not in genuine scenarios: {sorted(missing)}")
        extra = set(self.honest_outflows.mix) - {"ordinary", *self.network.lookalike_scenarios}
        if extra:
            raise ValueError(f"honest_outflows.mix has unknown account kinds: {sorted(extra)}")
        return self

    @field_validator("users")
    @classmethod
    def _users(cls, v):
        if set(v) != {"median"}:
            raise ValueError("users must contain only `median`")
        _check_spec("median", v["median"])
        return v


def load_data_config(path: str | Path = DEFAULT_DATA_CONFIG, overrides: dict | None = None
                     ) -> DataConfig:
    """Load and validate configs/data/v2.yaml. `overrides` is a nested dict merged on top."""
    raw = yaml.safe_load(Path(path).read_text(encoding="utf-8"))
    if overrides:
        raw = _merge(raw, overrides)
    return DataConfig.model_validate(raw)


def _merge(base: dict, extra: dict) -> dict:
    out = dict(base)
    for k, v in extra.items():
        out[k] = _merge(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


# ---------------------------------------------------------------- sampling
def _draw(key: str, spec: Any, n: int, rng: np.random.Generator) -> np.ndarray:
    if key in _CATEGORICAL:
        names = _CATEGORICAL[key]
        p = np.array([spec[k] for k in names], dtype=float)
        return np.array(names, dtype=object)[rng.choice(len(names), size=n, p=p / p.sum())]
    if key == "fri":
        p = np.asarray(spec, dtype=float)
        return rng.choice(4, size=n, p=p / p.sum()).astype(int)
    if isinstance(spec, (int, float)):
        return rng.random(n) < float(spec)
    if "lognormal" in spec:
        c, s = spec["lognormal"]
        x = np.exp(np.log(c) + s * rng.standard_normal(n))
    elif "loguniform" in spec:
        lo, hi = spec["loguniform"]
        x = np.exp(rng.uniform(np.log(lo), np.log(hi), n))
    elif "uniform" in spec:
        lo, hi = spec["uniform"]
        x = rng.uniform(lo, hi, n)
    elif "normal" in spec:
        m, s = spec["normal"]
        x = m + s * rng.standard_normal(n)
    elif "poisson" in spec:
        x = rng.poisson(spec["poisson"], n).astype(float) + spec.get("add", 0)
    else:  # recent
        lo, hi = spec["range"]
        hit = rng.random(n) < spec["recent"]
        vals = np.exp(rng.uniform(np.log(lo), np.log(hi), n))
        x = np.where(hit, vals, float(spec["none"]))
    if "clip" in spec:
        x = np.clip(x, *spec["clip"])
    if key == "hour":
        x = np.mod(x, 24.0)
    return x


def _sample_block(features: dict[str, Any], n: int, rng: np.random.Generator) -> dict:
    # Fixed key order keeps the stream stable regardless of YAML key order.
    return {k: _draw(k, features[k], n, rng) for k in sorted(FEATURE_KEYS)}


def _counts(weights: dict[str, float], total: int) -> dict[str, int]:
    """Deterministic largest-remainder split of `total` rows by weight."""
    names = list(weights)
    w = np.array([weights[k] for k in names], dtype=float)
    exact = total * w / w.sum()
    base = np.floor(exact).astype(int)
    order = np.argsort(-(exact - base), kind="stable")
    base[order[: total - base.sum()]] += 1
    return dict(zip(names, base.tolist(), strict=True))


def derive_flags(df: pd.DataFrame, d: Derive) -> pd.DataFrame:
    """(Re)compute the rule-engine flags from the raw v2 numbers. Returns the same frame."""
    df["new_device"] = df["hours_since_device_change"].to_numpy(float) < d.new_device_hours
    df["sim_change"] = df["hours_since_sim_change"].to_numpy(float) < d.sim_change_hours
    df["velocity"] = df["txns_last_hour"].to_numpy(int) >= d.velocity_txns
    df["far_location"] = df["distance_km"].to_numpy(float) > d.far_location_km
    return df


def _block_frame(cfg: DataConfig, raw: dict, median: np.ndarray, kind: str,
                 attack_type: str | None, scenario: str, evasive: np.ndarray,
                 obs_rng: np.random.Generator, category: str | None = None,
                 payer: np.ndarray | None = None) -> pd.DataFrame:
    n = len(median)
    amount = np.clip(np.rint(median * raw["ratio"]), 1, cfg.max_amount).astype(int)
    cov = cfg.coverage
    sim_seen = obs_rng.random(n) < cov.sim_change
    df = pd.DataFrame({
        "payer_id": payer if payer is not None else -1,
        "payee_id": "",
        "ring_id": -1,
        "ts_minutes": 0.0,
        "kind": kind,
        "attack_type": attack_type,
        "median": median.astype(int),
        "ratio": amount / median,
        "amount": amount,
        "network": raw["network"],
        "new_payee": raw["new_payee"].astype(bool),
        "remote": raw["remote"].astype(bool) & (obs_rng.random(n) < cov.remote),
        "fri": raw["fri"].astype(int),
        "u": 0.0,
        "hour": raw["hour"].astype(float),
        # an unseen SIM change looks like "no recent change"
        "hours_since_sim_change": np.where(sim_seen, raw["hours_since_sim_change"],
                                           cfg.derive.no_event_hours),
        "hours_since_device_change": raw["hours_since_device_change"].astype(float),
        "txns_last_hour": raw["txns_last_hour"].astype(int),
        "payee_age_days": raw["payee_age_days"].astype(float),
        "account_age_days": raw["account_age_days"].astype(float),
        "is_collect": raw["is_collect"].astype(bool),
        "on_call": raw["on_call"].astype(bool) & (obs_rng.random(n) < cov.on_call),
        "rooted": raw["rooted"].astype(bool) & (obs_rng.random(n) < cov.rooted),
        "failed_pin_24h": raw["failed_pin_24h"].astype(int),
        "distance_km": raw["distance_km"].astype(float),
        "started_from": raw["started_from"],
        "attack_category": category,
        "scenario": scenario,
        "evasive": evasive,
        "label": kind,
        "reported": False,
        "report_delay_hours": np.nan,
    })
    return derive_flags(df, cfg.derive)


def generate_v2(cfg: DataConfig, seed: int, evasive: bool = False,
                genuine_rows: int | None = None) -> pd.DataFrame:
    """One frame of genuine + attack rows for `seed` (columns: ALL_COLUMNS).

    evasive=False: `evasive.share_in_normal_data` of attacks use the evasive overrides.
    evasive=True:  every attack uses them (a stress test).
    `kind` is the true class; `label` is the noisy training label.
    """
    rng = make_rng(seed)
    obs_rng = make_side_rng(seed, 21)
    ev_rng = make_side_rng(seed, 22)
    noise_rng = make_side_rng(seed, 23)
    u_rng = make_side_rng(seed, 24)

    n_gen = cfg.sizes.genuine_rows if genuine_rows is None else genuine_rows
    share = cfg.sizes.attack_share
    n_att = max(len(ATTACK_TYPES), round(n_gen * share / (1 - share)))
    medians = np.rint(_draw("median", cfg.users["median"], cfg.sizes.n_users, rng)).astype(int)

    frames: list[pd.DataFrame] = []
    g = cfg.genuine
    for name, n in _counts({k: s.weight for k, s in g.scenarios.items()}, n_gen).items():
        if n == 0:
            continue
        feats = {**g.defaults, **g.scenarios[name].features}
        raw = _sample_block(feats, n, rng)
        payer = rng.integers(0, len(medians), n)
        frames.append(_block_frame(cfg, raw, medians[payer], "legit", None, name,
                                   np.zeros(n, bool), obs_rng, payer=payer))

    a = cfg.attacks
    ev_share = 1.0 if evasive else cfg.evasive.share_in_normal_data
    for name, n in _counts({k: s.weight for k, s in a.types.items()}, n_att).items():
        if n == 0:
            continue
        spec = a.types[name]
        feats = {**a.defaults, **spec.features}
        raw = _sample_block(feats, n, rng)
        is_ev = ev_rng.random(n) < ev_share
        if is_ev.any():
            ev_feats = {**feats, **{k: v for k, v in cfg.evasive.overrides.items()
                                    if k not in spec.immutable}}
            ev_raw = _sample_block(ev_feats, n, ev_rng)
            for k in raw:
                raw[k] = np.where(is_ev, ev_raw[k], raw[k])
        payer = rng.integers(0, len(medians), n)
        frames.append(_block_frame(cfg, raw, medians[payer], "attack", name, name, is_ev,
                                   obs_rng, category=spec.category, payer=payer))

    df = pd.concat(frames, ignore_index=True)
    _assign_network(cfg, df, make_side_rng(seed, 26))
    _assign_reporting(cfg, df, make_side_rng(seed, 27))
    ln = cfg.label_noise
    flip = np.where(df["kind"].to_numpy() == "attack", ln.attack_unreported, ln.genuine_disputed)
    flipped = noise_rng.random(len(df)) < flip
    df.loc[flipped, "label"] = np.where(df.loc[flipped, "kind"] == "attack", "legit", "attack")
    df["u"] = u_rng.random(len(df))
    # Shuffle so row order carries no information; the permutation is seeded too.
    order = make_side_rng(seed, 25).permutation(len(df))
    return df.iloc[order].reset_index(drop=True)[ALL_COLUMNS]


def _assign_network(cfg: DataConfig, df: pd.DataFrame, rng: np.random.Generator) -> None:
    """Give every row a receiving account and a timestamp, in place.

    Honest rows pay accounts from a Zipf-popular pool. Attack rows of each type are split into
    mule accounts (several victims each), mules into rings, and each mule is active for a few
    days. Receiving-account facts (payee age, FRI) are made consistent per account, and a share
    of mules are rented old accounts. IDs are shuffled so they reveal nothing about the label.
    """
    net = cfg.network
    kind = df["kind"].to_numpy()
    hour_min = df["hour"].to_numpy(float) * 60.0
    payee_num = np.empty(len(df), dtype=np.int64)
    ring = np.full(len(df), -1, dtype=np.int64)
    ts = np.empty(len(df))

    scen = df["scenario"].to_numpy()
    lookalike = np.isin(scen, net.lookalike_scenarios)
    # honest payments: popular accounts get more payments; any day, at the row's own hour
    honest = np.flatnonzero(kind == "legit")
    w = 1.0 / np.arange(1, net.genuine_payees + 1) ** net.payee_popularity
    payee_num[honest] = rng.choice(net.genuine_payees, size=len(honest), p=w / w.sum())
    ts[honest] = rng.integers(0, net.days, len(honest)) * 1440.0 + hour_min[honest]

    # abusers: groups of payers hit one busy honest shop within a short window
    ab = cfg.abuse
    abuse_rows = rng.permutation(np.flatnonzero(df["scenario"].to_numpy() == ab.scenario))
    top = min(ab.target_top_payees, net.genuine_payees)
    for k in range(0, len(abuse_rows), ab.payers_per_campaign):
        group = abuse_rows[k:k + ab.payers_per_campaign]
        start = rng.uniform(0, net.days * 1440.0 - ab.window_minutes)
        payee_num[group] = int(rng.integers(0, top))     # account 0 is the busiest
        ts[group] = start + rng.uniform(0, ab.window_minutes, len(group))
    if len(abuse_rows):   # keep the hour signal consistent with the chosen times
        df.loc[abuse_rows, "hour"] = (ts[abuse_rows] % 1440.0) / 60.0

    # attacks: victims -> mules -> rings, per attack type
    next_mule, next_ring = net.genuine_payees, 0
    aged_mules: list[int] = []
    for t in ATTACK_TYPES:
        rows = np.flatnonzero((kind == "attack") & (df["attack_type"].to_numpy() == t))
        rows = rng.permutation(rows)
        i = 0
        while i < len(rows):
            n_mules = int(rng.integers(net.mules_per_ring[0], net.mules_per_ring[1] + 1))
            start = rng.uniform(0, net.days)
            for _ in range(n_mules):
                if i >= len(rows):
                    break
                size = max(1, int(np.rint(_draw("v", net.victims_per_mule, 1, rng)[0])))
                life = float(_draw("l", net.mule_active_days, 1, rng)[0])
                take = rows[i:i + size]
                i += size
                payee_num[take] = next_mule
                ring[take] = next_ring
                day = np.floor(start + rng.uniform(0, life, len(take)))
                ts[take] = np.minimum(day, net.days - 1) * 1440.0 + hour_min[take]
                if rng.random() < net.rented_aged_mule_share:
                    aged_mules.append(next_mule)
                next_mule += 1
                start += life
            next_ring += 1

    # mixed-use mules: real people's rented accounts that also receive ordinary payments
    mule_ids = np.arange(net.genuine_payees, next_mule)
    ordinary = rng.permutation(np.flatnonzero(
        (kind == "legit") & ~lookalike & (scen != cfg.abuse.scenario)))
    pos = 0
    for m in mule_ids:
        if rng.random() >= net.mixed_use_mule_share:
            continue
        k = max(1, int(np.rint(_draw("k", net.honest_payments_per_mixed_mule, 1, rng)[0])))
        take = ordinary[pos:pos + k]
        pos += k
        payee_num[take] = m          # keep their own times: spread over the whole period

    # honest look-alikes: each such account gets a burst of new payers over a few days
    next_acct = next_mule
    for name in net.lookalike_scenarios:
        rows = rng.permutation(np.flatnonzero(scen == name))
        i = 0
        while i < len(rows):
            size = max(1, int(np.rint(_draw("n", net.payers_per_lookalike, 1, rng)[0])))
            life = float(_draw("d", net.lookalike_active_days, 1, rng)[0])
            take = rows[i:i + size]
            i += size
            start = rng.uniform(0, max(0.0, net.days - life))
            day = np.floor(start + rng.uniform(0, life, len(take)))
            payee_num[take] = next_acct
            ts[take] = np.minimum(day, net.days - 1) * 1440.0 + hour_min[take]
            next_acct += 1

    # one age and one FRI per receiving account: copy them from its first payment
    first = pd.Series(np.arange(len(df))).groupby(payee_num).transform("min").to_numpy()
    df["payee_age_days"] = df["payee_age_days"].to_numpy()[first]
    df["fri"] = df["fri"].to_numpy()[first]
    if aged_mules:
        aged = np.isin(payee_num, aged_mules)
        ages = _draw("a", net.aged_mule_payee_age_days, len(aged_mules), rng)
        lookup = dict(zip(aged_mules, ages, strict=True))
        df.loc[aged, "payee_age_days"] = [lookup[p] for p in payee_num[aged]]

    labels = rng.permutation(next_acct)
    df["payee_id"] = [f"P{labels[p]:06d}" for p in payee_num]
    df["ring_id"] = ring
    df["ts_minutes"] = ts


def _assign_reporting(cfg: DataConfig, df: pd.DataFrame, rng: np.random.Generator) -> None:
    """Decide, per scam victim, whether and how late they report. In place."""
    for cat in ATTACK_CATEGORIES:
        spec = getattr(cfg.reporting, cat)
        rows = np.flatnonzero((df["attack_category"] == cat).to_numpy())
        if not len(rows):
            continue
        reported = rng.random(len(rows)) < spec.report_prob
        delay = _draw("delay_hours", spec.delay_hours, len(rows), rng)
        df.loc[rows, "reported"] = reported
        df.loc[rows, "report_delay_hours"] = np.where(reported, delay, np.nan)


def generate_hops(cfg: DataConfig, df: pd.DataFrame, seed: int) -> pd.DataFrame:
    """Onward transfers made by mule accounts after they receive scam money.

    For every scam payment the receiving mule forwards `forward_share` of it to one of its
    next-layer accounts after `delay_minutes`; that account does the same, for `layers` hops in
    total, and the last account cashes out. One row per hop:

        source_ts, from_account, to_account, ts_minutes, amount, layer, payment_index

    `payment_index` is the row in `df` whose money is moving. `to_account == "CASHOUT"` means
    the money left the banking system (ATM, crypto, gift cards). Accounts after the first mule
    are named "L<number>" and never appear in `df`. Deterministic for (cfg, df, seed).
    """
    rng = make_side_rng(seed, 28)
    h = cfg.hops
    att = df[df["kind"] == "attack"].sort_values("ts_minutes", kind="stable")
    next_of: dict[str, list[str]] = {}
    counter = 0

    def nexts(account: str) -> list[str]:
        nonlocal counter
        if account not in next_of:
            k = int(rng.integers(h.next_accounts_per_mule[0], h.next_accounts_per_mule[1] + 1))
            next_of[account] = [f"L{counter + j:06d}" for j in range(k)]
            counter += k
        return next_of[account]

    slow = {m: bool(rng.random() < h.slow_mule_share) for m in sorted(set(att["payee_id"]))}
    rows = []
    for idx, r in zip(att.index, att.itertuples(index=False), strict=True):
        n_layers = int(rng.integers(h.layers[0], h.layers[1] + 1))
        account, t, amount = r.payee_id, float(r.ts_minutes), float(r.amount)
        for layer in range(1, n_layers + 1):
            spec = h.slow_first_hop_minutes if layer == 1 and slow[r.payee_id] else h.delay_minutes
            t += float(_draw("delay_minutes", spec, 1, rng)[0])
            amount *= float(_draw("forward_share", h.forward_share, 1, rng)[0])
            cands = nexts(account)
            to = "CASHOUT" if layer == n_layers else cands[int(rng.integers(0, len(cands)))]
            rows.append((float(r.ts_minutes), account, to, t, round(amount, 2), layer, idx))
            account = to
    return pd.DataFrame(rows, columns=["source_ts", "from_account", "to_account", "ts_minutes",
                                       "amount", "layer", "payment_index"])


def generate_outflows(cfg: DataConfig, df: pd.DataFrame, hops: pd.DataFrame,
                      seed: int) -> pd.DataFrame:
    """Every outgoing transfer from an account that appears as a payee in ``df``.

    Mules: their first-layer hops (from ``hops``). Honest accounts: transfers drawn from their
    outflow profile (keeper, sweeper, fast_payer, bulk_transfer) per incoming payment. Columns:

        account, ts_minutes, amount, payment_index, source ("mule_hop" or "honest"), profile

    ``source`` and ``profile`` are labels for evaluation only; a guard may read only account,
    ts_minutes and amount. Deterministic for (cfg, df, hops, seed).
    """
    rng = make_side_rng(seed, 29)
    ho = cfg.honest_outflows
    look = set(cfg.network.lookalike_scenarios)
    mule_ids = set(df.loc[df["kind"] == "attack", "payee_id"])

    first = hops[hops["layer"] == 1]
    parts = [pd.DataFrame({
        "account": first["from_account"].to_numpy(), "ts_minutes": first["ts_minutes"].to_numpy(),
        "amount": first["amount"].to_numpy(), "payment_index": first["payment_index"].to_numpy(),
        "source": "mule_hop", "profile": "mule"})]

    honest = df[(df["kind"] == "legit") & ~df["payee_id"].isin(mule_ids)]
    kind_of = (honest.groupby("payee_id")["scenario"]
               .agg(lambda s: s.iloc[0] if s.iloc[0] in look else "ordinary"))
    profile_of = {}
    for acct in sorted(kind_of.index):
        mix = ho.mix.get(kind_of[acct], ho.mix["ordinary"])
        names = list(OUTFLOW_PROFILES)
        p = np.array([mix[n] for n in names])
        profile_of[acct] = names[int(rng.choice(len(names), p=p / p.sum()))]

    prof = honest["payee_id"].map(profile_of).to_numpy()
    out = []
    for name in OUTFLOW_PROFILES:
        spec = ho.profiles[name]
        m = prof == name
        if not m.any():
            continue
        rows = honest[m]
        keep = rng.random(len(rows)) < spec.prob
        rows = rows[keep]
        share = _draw("share", spec.share, len(rows), rng)
        delay = _draw("delay_minutes", spec.delay_minutes, len(rows), rng)
        out.append(pd.DataFrame({
            "account": rows["payee_id"].to_numpy(),
            "ts_minutes": rows["ts_minutes"].to_numpy(float) + delay,
            "amount": np.round(rows["amount"].to_numpy(float) * share, 2),
            "payment_index": rows.index.to_numpy(), "source": "honest", "profile": name}))
    res = pd.concat(parts + out, ignore_index=True)
    return res.sort_values(["ts_minutes", "account"], kind="stable").reset_index(drop=True)


def split_v1(df: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """(legit_df, attacks_df) like sim.generate.generate, for code that expects that shape."""
    legit = df[df["kind"] == "legit"].reset_index(drop=True)
    attacks = df[df["kind"] == "attack"].reset_index(drop=True)
    return legit, attacks
