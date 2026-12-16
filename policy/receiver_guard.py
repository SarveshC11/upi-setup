"""Layer 2: the manipulation bit and the receiving-account guard.

Layer 1 (the risk model + rules) decides about ONE payment on the payer's side. Layer 2 looks
at ONE RECEIVING ACCOUNT across many payments:

1. ``manipulation_bit``: on the payer's side, each payment gets 1 bit: "this payment was made
   under manipulation signs" (a manipulation context is present AND the risk model is at least
   moderately worried). Only that bit, not call logs or app lists, travels with the payment.
2. ``run_guard``: on the receiving side, flagged payments from DIFFERENT payers build up a
   fading score per receiving account. When the score, the number of distinct flagged payers
   and their share of all payers are all high enough, incoming money to that account is held.

``run_guard`` only reads payer_id, payee_id, ts_minutes and amount (plus the bits). It never
sees labels such as kind, attack_type or ring_id.

Settings: configs/model/receiver_guard.yaml.
"""
from __future__ import annotations

from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd
import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_GUARD_CONFIG = ROOT / "configs" / "model" / "receiver_guard.yaml"
CONTEXT_SIGNALS = ("on_call", "remote", "link", "qr_to_new_payee", "collect")
GUARD_INPUT_COLUMNS = ("payer_id", "payee_id", "ts_minutes", "amount")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class BitConfig(_Strict):
    context: dict[str, bool]
    min_risk: str | float

    @field_validator("context")
    @classmethod
    def _known(cls, v):
        if set(v) != set(CONTEXT_SIGNALS):
            raise ValueError(f"context must list exactly {CONTEXT_SIGNALS}")
        return v

    @field_validator("min_risk")
    @classmethod
    def _risk(cls, v):
        if isinstance(v, str) and v not in ("tier1", "tier2", "tier3"):
            raise ValueError("min_risk must be tier1, tier2, tier3 or a number in [0, 1]")
        if not isinstance(v, str) and not 0 <= v <= 1:
            raise ValueError("min_risk number must be in [0, 1]")
        return v


class GuardConfig(_Strict):
    full_weight_amount: float = Field(gt=0)
    half_life_hours: float = Field(gt=0)
    lookback_hours: float = Field(gt=0)
    score_threshold: float = Field(gt=0)
    min_flagged_payers: int = Field(ge=1)
    min_flagged_share: float = Field(ge=0, le=1)
    hold_hours: float = Field(gt=0)


class OutflowHoldConfig(_Strict):
    watch_hours: float = Field(gt=0)
    window_hours: float = Field(gt=0)
    min_pass_through: float = Field(gt=0)
    min_amount: float = Field(ge=0)


class SimulationAssumptions(_Strict):
    honest_release_minutes: float = Field(ge=0)
    rented_mule_kyc_pass: float = Field(ge=0, le=1)


class Layer2Config(_Strict):
    manipulation_bit: BitConfig
    receiver_guard: GuardConfig
    outflow_hold: OutflowHoldConfig
    simulation_assumptions: SimulationAssumptions


def load_layer2_config(path: str | Path = DEFAULT_GUARD_CONFIG,
                       overrides: dict | None = None) -> Layer2Config:
    raw = yaml.safe_load(Path(path).read_text(encoding="utf-8"))
    for section, values in (overrides or {}).items():
        raw[section] = {**raw[section], **values}
    return Layer2Config.model_validate(raw)


# ---------------------------------------------------------------- the manipulation bit
def manipulation_context(df: pd.DataFrame, cfg: BitConfig) -> np.ndarray:
    """True where at least one enabled manipulation signal is present."""
    c = cfg.context
    started = df["started_from"].to_numpy()
    parts = []
    if c["on_call"]:
        parts.append(df["on_call"].to_numpy(bool))
    if c["remote"]:
        parts.append(df["remote"].to_numpy(bool))
    if c["link"]:
        parts.append(started == "link")
    if c["qr_to_new_payee"]:
        parts.append((started == "qr") & df["new_payee"].to_numpy(bool))
    if c["collect"]:
        parts.append(df["is_collect"].to_numpy(bool))
    return np.logical_or.reduce(parts) if parts else np.zeros(len(df), bool)


def resolve_min_risk(cfg: BitConfig, tier_thresholds: dict[str, float] | None) -> float:
    if isinstance(cfg.min_risk, str):
        if not tier_thresholds:
            raise ValueError(f"min_risk={cfg.min_risk!r} needs the model's tier thresholds")
        return float(tier_thresholds[cfg.min_risk[-1]])
    return float(cfg.min_risk)


def manipulation_bit(df: pd.DataFrame, risk: np.ndarray, cfg: BitConfig,
                     tier_thresholds: dict[str, float] | None = None) -> np.ndarray:
    """1 where a manipulation context is present AND risk >= min_risk, else 0."""
    min_risk = resolve_min_risk(cfg, tier_thresholds)
    return (manipulation_context(df, cfg) & (np.asarray(risk) >= min_risk)).astype(np.int8)


# ---------------------------------------------------------------- the receiving-account guard
def run_guard(df: pd.DataFrame, bits: np.ndarray, cfg: GuardConfig) -> pd.DataFrame:
    """Replay payments in time order and decide, for each, what the guard does.

    Returns a frame aligned with ``df`` (same index) with:
        guard_score       fading weighted count of distinct flagged payers, incl. this payment
        flagged_payers    distinct payers with a live flag on this account, incl. this payment
        flagged_share     flagged_payers / distinct payers in the lookback, incl. this payment
        trips             True if this payment makes the guard trip (account was not held)
        held              True if this payment arrives while the account is held, or trips it
        hold_started_at   minute the current hold began (NaN if not held)
    """
    missing = [c for c in GUARD_INPUT_COLUMNS if c not in df]
    if missing:
        raise KeyError(f"run_guard needs columns {missing}")
    bits = np.asarray(bits).astype(bool)
    if len(bits) != len(df):
        raise ValueError("bits must have one value per payment")

    order = np.argsort(df["ts_minutes"].to_numpy(float), kind="stable")
    payer = df["payer_id"].to_numpy()[order]
    payee = df["payee_id"].to_numpy()[order]
    ts = df["ts_minutes"].to_numpy(float)[order]
    amount = df["amount"].to_numpy(float)[order]
    flag = bits[order]

    lookback = cfg.lookback_hours * 60.0
    decay = np.log(2) / (cfg.half_life_hours * 60.0)
    hold_len = cfg.hold_hours * 60.0
    seen: dict[str, dict] = defaultdict(dict)       # payee -> {payer: last_seen_minute}
    flags: dict[str, dict] = defaultdict(dict)      # payee -> {payer: (minute, weight)}
    hold_until: dict[str, float] = {}
    hold_start: dict[str, float] = {}

    n = len(df)
    score = np.zeros(n)
    n_flagged = np.zeros(n, dtype=np.int64)
    share = np.zeros(n)
    trips = np.zeros(n, dtype=bool)
    held = np.zeros(n, dtype=bool)
    started = np.full(n, np.nan)

    for i in range(n):
        p, t = payee[i], ts[i]
        s, f = seen[p], flags[p]
        for q in [q for q, last in s.items() if t - last > lookback]:
            del s[q]
        for q in [q for q, (when, _) in f.items() if t - when > lookback]:
            del f[q]
        s[payer[i]] = t
        if flag[i]:
            w = min(1.0, amount[i] / cfg.full_weight_amount)
            old = f.get(payer[i])
            # per payer keep the strongest flag, judged by its value right now
            if old is None or w >= old[1] * np.exp(-decay * (t - old[0])):
                f[payer[i]] = (t, w)
        sc = sum(w * np.exp(-decay * (t - when)) for when, w in f.values())
        score[i], n_flagged[i] = sc, len(f)
        share[i] = len(f) / max(1, len(s))

        if hold_until.get(p, -np.inf) >= t:
            held[i], started[i] = True, hold_start[p]
        elif (sc >= cfg.score_threshold and len(f) >= cfg.min_flagged_payers
              and share[i] >= cfg.min_flagged_share):
            trips[i] = held[i] = True
            hold_start[p], hold_until[p] = t, t + hold_len
            started[i] = t

    out = pd.DataFrame({
        "guard_score": score, "flagged_payers": n_flagged, "flagged_share": share,
        "trips": trips, "held": held, "hold_started_at": started,
    })
    out.index = df.index[order]
    return out.loc[df.index]


def run_guard_v2(payments: pd.DataFrame, bits: np.ndarray, outflows: pd.DataFrame,
                 cfg: GuardConfig, hold: OutflowHoldConfig) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Guard v2: watch on pooled manipulation bits, pause only fast pass-through outflows.

    ``payments`` needs payer_id, payee_id, ts_minutes, amount (one row per incoming payment).
    ``outflows`` needs account, ts_minutes, amount (one row per outgoing transfer).
    Returns (incoming, outgoing), aligned with the inputs' indexes:
        incoming: guard_score, flagged_payers, flagged_share, starts_watch, watched
        outgoing: watched, pass_through, paused
    Labels are never read.
    """
    for c in GUARD_INPUT_COLUMNS:
        if c not in payments:
            raise KeyError(f"run_guard_v2 needs payments column {c!r}")
    for c in ("account", "ts_minutes", "amount"):
        if c not in outflows:
            raise KeyError(f"run_guard_v2 needs outflows column {c!r}")
    bits = np.asarray(bits).astype(bool)
    if len(bits) != len(payments):
        raise ValueError("bits must have one value per payment")

    n_in, n_out = len(payments), len(outflows)
    t_all = np.concatenate([payments["ts_minutes"].to_numpy(float),
                            outflows["ts_minutes"].to_numpy(float)])
    is_out = np.concatenate([np.zeros(n_in, bool), np.ones(n_out, bool)])
    # incoming before outgoing at the same minute, then stable
    order = np.lexsort((np.arange(n_in + n_out), is_out, t_all))
    in_payer = payments["payer_id"].to_numpy()
    in_payee = payments["payee_id"].to_numpy()
    in_amt = payments["amount"].to_numpy(float)
    out_acct = outflows["account"].to_numpy()
    out_amt = outflows["amount"].to_numpy(float)

    lookback = cfg.lookback_hours * 60.0
    decay = np.log(2) / (cfg.half_life_hours * 60.0)
    window = hold.window_hours * 60.0
    watch_len = hold.watch_hours * 60.0
    seen: dict = defaultdict(dict)
    flags: dict = defaultdict(dict)
    watch_until: dict = {}
    inflow: dict = defaultdict(list)     # account -> [(minute, amount)]
    outflow: dict = defaultdict(list)

    score = np.zeros(n_in)
    n_flagged = np.zeros(n_in, dtype=np.int64)
    share = np.zeros(n_in)
    starts = np.zeros(n_in, bool)
    watched_in = np.zeros(n_in, bool)
    watched_out = np.zeros(n_out, bool)
    pass_through = np.zeros(n_out)
    paused = np.zeros(n_out, bool)

    for k in order:
        t = t_all[k]
        if not is_out[k]:
            i = k
            acct = in_payee[i]
            s, f = seen[acct], flags[acct]
            for q in [q for q, last in s.items() if t - last > lookback]:
                del s[q]
            for q in [q for q, (when, _) in f.items() if t - when > lookback]:
                del f[q]
            s[in_payer[i]] = t
            if bits[i]:
                w = min(1.0, in_amt[i] / cfg.full_weight_amount)
                old = f.get(in_payer[i])
                if old is None or w >= old[1] * np.exp(-decay * (t - old[0])):
                    f[in_payer[i]] = (t, w)
            sc = sum(w * np.exp(-decay * (t - when)) for when, w in f.values())
            score[i], n_flagged[i], share[i] = sc, len(f), len(f) / max(1, len(s))
            inflow[acct].append((t, in_amt[i]))
            if (sc >= cfg.score_threshold and len(f) >= cfg.min_flagged_payers
                    and share[i] >= cfg.min_flagged_share):
                if watch_until.get(acct, -np.inf) < t:
                    starts[i] = True
                watch_until[acct] = t + watch_len          # each new trip extends the watch
            watched_in[i] = watch_until.get(acct, -np.inf) >= t
        else:
            j = k - n_in
            acct = out_acct[j]
            ins = [(w, a) for w, a in inflow[acct] if t - w <= window]
            outs = [(w, a) for w, a in outflow[acct] if t - w <= window]
            inflow[acct], outflow[acct] = ins, outs
            total_in = sum(a for _, a in ins)
            total_out = sum(a for _, a in outs) + out_amt[j]
            # spending old savings with no recent income is not "passing money through"
            pass_through[j] = total_out / total_in if total_in >= hold.min_amount else 0.0
            watched_out[j] = watch_until.get(acct, -np.inf) >= t
            paused[j] = (watched_out[j] and pass_through[j] >= hold.min_pass_through
                         and out_amt[j] >= hold.min_amount)
            outflow[acct].append((t, out_amt[j]))

    incoming = pd.DataFrame({"guard_score": score, "flagged_payers": n_flagged,
                             "flagged_share": share, "starts_watch": starts,
                             "watched": watched_in}, index=payments.index)
    outgoing = pd.DataFrame({"watched": watched_out, "pass_through": pass_through,
                             "paused": paused}, index=outflows.index)
    return incoming, outgoing
