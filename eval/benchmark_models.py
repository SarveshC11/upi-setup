"""Benchmark candidate risk models on data v2 and pick one.

    python -m eval.benchmark_models --out results/benchmark_v2
    python -m eval.benchmark_models --out results/bench_quick --quick

Protocol (all data is synthetic, from configs/data/v2.yaml)
    train seeds       fit every model (noisy `label` column, as in real life)
    validation seeds  choose alert thresholds, calibrate, and SELECT the winner
    test seeds        final numbers only, normal and fully-evasive; scored on true `kind`
    leave-one-out     for each attack type, retrain without it and measure how much of that
                      unseen type is still caught

The v1 rule engine (policy.engine, configs/default.yaml weights) is scored on the same rows
as a reference. "Budget 5%" means the threshold is set on validation so that 5% of genuine
payments get any extra check; the test column reports the rate actually observed.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import platform
import subprocess
import time
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.isotonic import IsotonicRegression
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score

from baselines.models_v2 import FEATURES_V2, Candidate, candidates, fit, predict_risk
from common.config import load_config
from policy.engine import score_frame
from sim.generate_v2 import (
    ATTACK_TYPES,
    DEFAULT_DATA_CONFIG,
    derive_flags,
    generate_v2,
    load_data_config,
)

BUDGETS = (0.01, 0.05)
RULES = "rules_v1"
# Rule-floor variants: the rules override the model only when their own score is at least
# this many points (0 = always take the higher of the two; 50 = rule tier 2+; 70 = tier 3).
FLOOR_FROM = (0, 50, 70)


# ---------------------------------------------------------------- data
def _frames(cfg, seeds, evasive=False, genuine_rows=None):
    return pd.concat([generate_v2(cfg, s, evasive=evasive, genuine_rows=genuine_rows)
                      for s in seeds], ignore_index=True)


def rule_risk(df: pd.DataFrame, weights: dict, cap: int, bands) -> np.ndarray:
    return score_frame(df, weights, cap, bands) / cap


# ---------------------------------------------------------------- metrics
def threshold_for_budget(val_risk: np.ndarray, val_is_attack: np.ndarray, budget: float):
    """Smallest threshold that flags at most `budget` of validation genuine rows."""
    g = np.sort(val_risk[~val_is_attack])
    k = int(np.floor(len(g) * (1 - budget)))
    thr = g[min(k, len(g) - 1)]
    # with ties (integer rule scores), step up until the budget holds
    if (g >= thr).mean() > budget:
        above = g[g > thr]
        thr = above[0] if len(above) else np.nextafter(thr, np.inf)
    return float(thr)


def evaluate(risk: np.ndarray, df: pd.DataFrame, thresholds: dict[float, float]) -> dict:
    y = (df["kind"] == "attack").to_numpy()
    amt = df["amount"].to_numpy(float)
    out = {"roc_auc": roc_auc_score(y, risk), "avg_precision": average_precision_score(y, risk)}
    for b, thr in thresholds.items():
        flag = risk >= thr
        tag = f"{round(b * 100)}pct"
        out[f"recall_at_{tag}"] = flag[y].mean()
        out[f"genuine_flagged_at_{tag}"] = flag[~y].mean()
        out[f"value_caught_at_{tag}"] = amt[y & flag].sum() / amt[y].sum()
        out[f"precision_at_{tag}"] = (flag & y).sum() / max(1, flag.sum())
        if "attack_category" in df:
            for cat in ("takeover", "manipulation"):
                m = y & (df["attack_category"] == cat).to_numpy()
                if m.any():
                    out[f"recall_{cat}_at_{tag}"] = flag[m].mean()
    return out


def per_type_recall(risk, df, thr) -> dict:
    y = (df["kind"] == "attack").to_numpy()
    out = {}
    for t in ATTACK_TYPES:
        m = y & (df["attack_type"] == t).to_numpy()
        out[t] = (risk[m] >= thr).mean() if m.any() else np.nan
    return out


def _time_fn(call, repeats: int = 200) -> tuple[float, float]:
    times = []
    for _ in range(repeats):
        t = time.perf_counter()
        call()
        times.append((time.perf_counter() - t) * 1000)
    return float(np.median(times)), float(np.percentile(times, 95))


def latency_ms(cand: Candidate, model, row: pd.DataFrame) -> tuple[float, float]:
    """Single-payment latency (ms, p50/p95), single-threaded as in a web request."""
    if "n_jobs" in model.get_params():
        model.set_params(n_jobs=1)
    return _time_fn(lambda: predict_risk(cand, model, row))


# Each perturbation switches one risk signal ON (or makes it worse). A sensible risk model
# should never give a LOWER score afterwards.
PERTURBATIONS = {
    "new_payee": lambda d: d.assign(new_payee=True),
    "remote": lambda d: d.assign(remote=True),
    "on_call": lambda d: d.assign(on_call=True),
    "rooted": lambda d: d.assign(rooted=True),
    "public_network": lambda d: d.assign(network="public"),
    "sim_changed_2h_ago": lambda d: d.assign(
        hours_since_sim_change=np.minimum(d["hours_since_sim_change"], 2.0)),
    "device_changed_2h_ago": lambda d: d.assign(
        hours_since_device_change=np.minimum(d["hours_since_device_change"], 2.0)),
    "plus_5_payments": lambda d: d.assign(txns_last_hour=d["txns_last_hour"] + 5),
    "plus_3_failed_pins": lambda d: d.assign(failed_pin_24h=d["failed_pin_24h"] + 3),
    "far_away_500km": lambda d: d.assign(distance_km=np.maximum(d["distance_km"], 500.0)),
    "fri_up_one": lambda d: d.assign(fri=np.minimum(d["fri"] + 1, 3)),
    "amount_x5": lambda d: d.assign(amount=d["amount"] * 5, ratio=d["ratio"] * 5),
    # manual -> link only: QR has no forced direction, so qr -> link is not a pure risk increase
    "opened_from_link": lambda d: d.assign(
        started_from=np.where(d["started_from"] == "manual", "link", d["started_from"])),
}


def monotonic_violations(score_fn, sample: pd.DataFrame, derive,
                         threshold: float | None = None):
    """Share of (row, perturbation) pairs where adding risk LOWERED the score.

    Without `threshold` returns that share. With it, returns (share, flag_lost) where
    flag_lost counts only drops that take a flagged payment below the alert threshold,
    i.e. drops that change the decision.
    """
    base = score_fn(sample)
    bad = lost = total = 0
    for f in PERTURBATIONS.values():
        pert = derive_flags(f(sample.copy()), derive)
        s = score_fn(pert)
        bad += int((s < base - 1e-6).sum())
        if threshold is not None:
            lost += int(((base >= threshold) & (s < threshold)).sum())
        total += len(s)
    return bad / total if threshold is None else (bad / total, lost / total)


# ---------------------------------------------------------------- presets
_NEUTRAL = dict(
    median=400, amount=400, network="home", new_payee=False, fri=0, hour=14.0,
    hours_since_sim_change=720.0, hours_since_device_change=720.0, txns_last_hour=0,
    payee_age_days=900.0, account_age_days=1200.0, is_collect=False, on_call=False,
    remote=False, rooted=False, failed_pin_24h=0, distance_km=3.0, started_from="manual",
)
PRESETS: dict[str, tuple[str, dict]] = {
    "Chai stall": ("legit", dict(amount=288, network="mobile", started_from="qr")),
    "Genuine bill payment link": ("legit", dict(
        amount=1200, new_payee=True, started_from="link", payee_age_days=2500.0)),
    "Rent to known landlord": ("legit", dict(amount=15000, hour=10.0)),
    "Deposit to new genuine payee": ("legit", dict(
        amount=45000, median=250, new_payee=True, payee_age_days=1500.0, hour=12.0)),
    "Traveller paying a hotel": ("legit", dict(
        amount=3000, network="public", new_payee=True, distance_km=1200.0,
        payee_age_days=2000.0)),
    "New phone, normal payment": ("legit", dict(amount=500, hours_since_device_change=20.0)),
    "SIM-swap fraud": ("attack", dict(
        amount=45000, median=250, network="public", new_payee=True,
        hours_since_sim_change=3.0, hours_since_device_change=2.0, txns_last_hour=3,
        failed_pin_24h=2, hour=2.0, distance_km=400.0, payee_age_days=7.0)),
    "Screen-share scam": ("attack", dict(
        amount=45000, median=250, new_payee=True, remote=True, on_call=True,
        payee_age_days=10.0)),
    "Stolen phone": ("attack", dict(
        amount=45000, median=250, new_payee=True, txns_last_hour=5, distance_km=300.0,
        failed_pin_24h=3, hour=1.0, payee_age_days=15.0)),
    "Stolen phone, careful thief": ("attack", dict(
        amount=2000, median=250, network="mobile", new_payee=True, txns_last_hour=1,
        distance_km=300.0, failed_pin_24h=3, hour=23.0, payee_age_days=200.0)),
    "Fake merchant collect request": ("attack", dict(
        amount=5000, is_collect=True, new_payee=True, on_call=True, fri=2,
        payee_age_days=5.0)),
    "QR 'scan to receive' scam": ("attack", dict(
        amount=4000, new_payee=True, on_call=True, started_from="qr", payee_age_days=8.0)),
    "Fake customer care": ("attack", dict(
        amount=2500, new_payee=True, on_call=True, remote=True, payee_age_days=12.0)),
    "Phishing link (fake KYC SMS)": ("attack", dict(
        amount=2000, new_payee=True, started_from="link", hour=20.0, payee_age_days=10.0)),
}


def preset_frame(derive) -> pd.DataFrame:
    rows = []
    for name, (kind, kw) in PRESETS.items():
        r = {**_NEUTRAL, **kw, "preset": name, "expected": kind}
        r["ratio"] = r["amount"] / r["median"]
        rows.append(r)
    return derive_flags(pd.DataFrame(rows), derive)


# ---------------------------------------------------------------- winner
# Within TIE_TOLERANCE average precision of the best eligible system, models earlier in this
# list win: scikit-learn needs no extra library in the service, so it is preferred in a tie.
PREFERRED = ("histgb_monotonic", "lightgbm_monotonic", "xgboost_monotonic")
TIE_TOLERANCE = 0.01


def choose_winner(systems: pd.DataFrame, eligible: list[str],
                  tolerance: float = TIE_TOLERANCE,
                  preferred: tuple[str, ...] = PREFERRED) -> dict:
    """Pick the system to deploy from the validation results.

    `systems`: one row per (model + rules floor) system on the NORMAL scenario, indexed by
    system name, with columns base_model, floor_from, val_avg_precision and
    monotonic_violation_rate.

    Rule: only systems that NEVER lowered the score when a risk signal was switched on
    (monotonic_violation_rate == 0) and whose model is in `eligible` can win; among them,
    the highest validation average precision wins. Test seeds are never looked at.
    A non-monotonic system can only win if no monotonic one was run (e.g. --models subset),
    and the rule string then says so.
    """
    best_overall = systems["val_avg_precision"].idxmax()
    ok = systems[(systems["monotonic_violation_rate"] == 0)
                 & systems["base_model"].isin(eligible)]
    if len(ok):
        best = ok["val_avg_precision"].max()
        tied = ok[ok["val_avg_precision"] >= best - tolerance]
        rank = {m: i for i, m in enumerate(preferred)}
        chosen = min(tied.index, key=lambda k: (rank.get(tied.loc[k, "base_model"], len(rank)),
                                                -tied.loc[k, "val_avg_precision"]))
        rule = "best never-lowers-risk system"
        if chosen != ok["val_avg_precision"].idxmax():
            rule += (f" (statistical tie within {tolerance} AP; preferred because it needs "
                     "no extra library)")
    else:
        chosen = best_overall
        rule = "WARNING: no never-lowers-risk model in this run; picked best overall"
    row = systems.loc[chosen]
    return {
        "system": chosen, "base_model": row["base_model"], "floor_from": int(row["floor_from"]),
        "rule": rule, "best_overall": best_overall,
        "gap_to_best": float(systems.loc[best_overall, "val_avg_precision"]
                             - row["val_avg_precision"]),
    }


# ---------------------------------------------------------------- main
def run(out: Path, quick: bool = False, skip_loao: bool = False, only: list[str] | None = None,
        data_config: Path = DEFAULT_DATA_CONFIG) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    dcfg = load_data_config(data_config)
    pol = load_config().policy
    weights = pol.weights.model_dump()
    bands = (pol.amount_bands.mid_low, pol.amount_bands.mid_high)
    rows = 8000 if quick else None
    tr_seeds = dcfg.seeds.train[:2] if quick else dcfg.seeds.train
    te_seeds = dcfg.seeds.test[:2] if quick else dcfg.seeds.test

    t0 = time.time()
    train = _frames(dcfg, tr_seeds, genuine_rows=rows)
    val = _frames(dcfg, dcfg.seeds.validation, genuine_rows=rows)
    test_n = _frames(dcfg, te_seeds, genuine_rows=rows)
    test_e = _frames(dcfg, te_seeds, evasive=True, genuine_rows=rows)
    val_y = (val["kind"] == "attack").to_numpy()
    print(f"data: train {len(train)} val {len(val)} test {len(test_n)} "
          f"({time.time() - t0:.1f}s)")

    cands = [c for c in candidates() if not only or c.name in only]
    sample = test_n.sample(n=min(2000, len(test_n)), random_state=0).reset_index(drop=True)
    one_row = test_n.iloc[[0]]

    def rules_fn(d):
        return rule_risk(d, weights, pol.score_cap, bands)

    results, per_type, risks = [], [], {}
    # reference: the v1 rule engine
    entries = [(RULES, None, None)] + [(c.name, c, None) for c in cands]
    for name, cand, _ in entries:
        t = time.time()
        if cand is None:
            fn, fit_s, supervised = rules_fn, 0.0, False
            lat = _time_fn(lambda: rules_fn(one_row))
        else:
            model = fit(cand, train)
            fit_s = time.time() - t

            def fn(d, cand=cand, model=model):
                return predict_risk(cand, model, d)
            lat = latency_ms(cand, model, one_row)
            supervised = cand.supervised
        rv, rn, re_ = fn(val), fn(test_n), fn(test_e)
        risks[name] = {"val": rv, "test_normal": rn, "test_evasive": re_, "fn": fn}
        thr = {b: threshold_for_budget(rv, val_y, b) for b in BUDGETS}
        m_val = evaluate(rv, val, thr)
        for scen, d, r in (("normal", test_n, rn), ("evasive", test_e, re_)):
            m = evaluate(r, d, thr)
            results.append({
                "model": name, "scenario": scen, **m,
                "val_avg_precision": m_val["avg_precision"],
                "brier": brier_score_loss((d["kind"] == "attack"), r) if supervised else np.nan,
                "fit_seconds": fit_s, "latency_ms_p50": lat[0], "latency_ms_p95": lat[1],
                "monotonic_violation_rate": np.nan, "decision_lost_rate": np.nan,
                "note": "" if cand is None else cand.note,
            })
            per_type.append({"model": name, "scenario": scen,
                             **per_type_recall(r, d, thr[0.05])})
        mv, lost = monotonic_violations(fn, sample, dcfg.derive, thr[0.05])
        for row in results[-2:]:
            row["monotonic_violation_rate"] = mv
            row["decision_lost_rate"] = lost
        print(f"  {name:28s} valAP {m_val['avg_precision']:.3f}  "
              f"testAP {results[-2]['avg_precision']:.3f}  "
              f"evasiveAP {results[-1]['avg_precision']:.3f}  mono {mv:.3%}  fit {fit_s:.1f}s")

    summary = pd.DataFrame(results)
    summary.to_csv(out / "summary.csv", index=False)
    pd.DataFrame(per_type).to_csv(out / "per_type_recall_at_5pct.csv", index=False)

    # ---- rules as a floor: final = max(model, rules), for every supervised model.
    # This is the system that would be deployed, so the winner is chosen on it.
    sup = [c for c in cands if c.supervised]
    rv_rules = risks[RULES]
    hyb = []
    cap = pol.score_cap

    def floored(model_risk, rule_risk_, floor_from):
        rule_part = np.where(rule_risk_ * cap >= floor_from, rule_risk_, 0.0)
        return np.maximum(model_risk, rule_part)

    for c in sup:
        r = risks[c.name]
        for ff in FLOOR_FROM:
            hv = floored(r["val"], rv_rules["val"], ff)
            thr = {b: threshold_for_budget(hv, val_y, b) for b in BUDGETS}
            mv, lost = monotonic_violations(
                lambda d, f=r["fn"], ff=ff: floored(f(d), rules_fn(d), ff), sample, dcfg.derive,
                thr[0.05])
            for scen, key, d in (("normal", "test_normal", test_n),
                                 ("evasive", "test_evasive", test_e)):
                h = floored(r[key], rv_rules[key], ff)
                hyb.append({"system": f"{c.name} + rules floor from {ff}", "base_model": c.name,
                            "floor_from": ff, "scenario": scen, **evaluate(h, d, thr),
                            "val_avg_precision": evaluate(hv, val, thr)["avg_precision"],
                            "monotonic_violation_rate": mv, "decision_lost_rate": lost})
    hyb = pd.DataFrame(hyb)
    hyb.to_csv(out / "hybrid_floor.csv", index=False)

    # ---- winner: chosen on VALIDATION only, using the deployed (floored) system
    hn = hyb[hyb.scenario == "normal"].set_index("system")
    eligible = [c.name for c in sup if c.features == FEATURES_V2]
    pick = choose_winner(hn, eligible)
    winner, winner_floor = pick["base_model"], pick["floor_from"]
    best_any, best_mono = pick["best_overall"], pick["system"]
    print(f"winner (validation): {pick['system']}  [{pick['rule']}; best overall "
          f"{pick['best_overall']}, {pick['gap_to_best']:.3f} AP below it]")

    # ---- leave-one-attack-type-out
    loao = []
    if not skip_loao:
        for cand in cands:
            for t in ATTACK_TYPES:
                keep = ~((train["kind"] == "attack") & (train["attack_type"] == t))
                model = fit(cand, train[keep])
                rv = predict_risk(cand, model, val)
                thr = threshold_for_budget(rv, val_y, 0.05)
                m = (test_n["attack_type"] == t).to_numpy()
                loao.append({"model": cand.name, "held_out_type": t,
                             "recall_at_5pct": (predict_risk(cand, model, test_n)[m] >= thr)
                             .mean()})
            print(f"  loao {cand.name} done")
        r = risks[RULES]
        thr = threshold_for_budget(r["val"], val_y, 0.05)
        for t in ATTACK_TYPES:
            m = (test_n["attack_type"] == t).to_numpy()
            loao.append({"model": RULES, "held_out_type": t,
                         "recall_at_5pct": (r["test_normal"][m] >= thr).mean()})
        pd.DataFrame(loao).pivot(index="model", columns="held_out_type",
                                 values="recall_at_5pct").to_csv(out / "leave_one_type_out.csv")

    # ---- calibration of the winner (isotonic, fitted on validation)
    w = risks[winner]
    iso = IsotonicRegression(out_of_bounds="clip").fit(w["val"], val_y)
    y_test = (test_n["kind"] == "attack").to_numpy()
    cal = iso.predict(w["test_normal"])
    bins = np.array([0, .01, .05, .1, .2, .4, .6, .8, 1.0001])
    rel = []
    for lo, hi in zip(bins[:-1], bins[1:], strict=True):
        m = (cal >= lo) & (cal < hi)
        if m.any():
            rel.append({"bin": f"{lo:.2f}-{min(hi, 1):.2f}", "rows": int(m.sum()),
                        "mean_predicted": cal[m].mean(), "observed_attack_rate": y_test[m].mean()})
    pd.DataFrame(rel).to_csv(out / "calibration_winner.csv", index=False)
    calib = {"brier_raw": brier_score_loss(y_test, w["test_normal"]),
             "brier_calibrated": brier_score_loss(y_test, cal)}

    # ---- presets
    pf = preset_frame(dcfg.derive)
    pres = pf[["preset", "expected"]].copy()
    pres["rules_v1"] = np.rint(rule_risk(pf, weights, pol.score_cap, bands) * 100).astype(int)
    for name in [c.name for c in cands]:
        pres[name] = np.rint(risks[name]["fn"](pf) * 100).astype(int)
    pres.to_csv(out / "presets.csv", index=False)

    info = {
        "command": "python -m eval.benchmark_models" + (" --quick" if quick else ""),
        "data_config": str(data_config), "data_config_sha256": hashlib.sha256(
            Path(data_config).read_bytes()).hexdigest()[:16],
        "git_commit": _git(), "python": platform.python_version(),
        "libraries": _versions(), "train_seeds": tr_seeds,
        "validation_seeds": dcfg.seeds.validation, "test_seeds": te_seeds,
        "rows": {"train": len(train), "validation": len(val), "test": len(test_n)},
        "attack_share_test": float(y_test.mean()), "winner": winner,
        "winner_floor_from": winner_floor, "winner_rule": pick["rule"],
        "winner_gap_to_best_overall": pick["gap_to_best"],
        "best_overall_on_validation": best_any, "best_monotonic_on_validation": best_mono,
        "calibration": calib, "seconds": round(time.time() - t0, 1),
    }
    (out / "run_info.json").write_text(json.dumps(info, indent=2, default=float))
    _write_report(out, summary, pd.DataFrame(per_type), pd.DataFrame(loao), pres,
                  hyb, pd.DataFrame(rel), info)
    return info


def _git() -> str:
    try:
        return subprocess.check_output(["git", "rev-parse", "--short", "HEAD"],
                                       text=True, stderr=subprocess.DEVNULL).strip()
    except Exception:
        return "unknown"


def _versions() -> dict:
    out = {}
    for mod in ("numpy", "pandas", "sklearn", "lightgbm", "xgboost"):
        try:
            out[mod] = __import__(mod).__version__
        except Exception:
            out[mod] = "missing"
    return out


def _md(df: pd.DataFrame, floatfmt: str = ".3f") -> str:
    cols = list(df.columns)
    lines = ["| " + " | ".join(cols) + " |", "|" + "---|" * len(cols)]
    for _, r in df.iterrows():
        cells = [format(v, floatfmt) if isinstance(v, float) else str(v) for v in r]
        lines.append("| " + " | ".join(cells) + " |")
    return "\n".join(lines)


def _overall_note(info: dict) -> str:
    if info["best_overall_on_validation"] == info["best_monotonic_on_validation"]:
        return "- The winner is also the best system of any kind on validation."
    note = (f"- Best system of any kind on validation: {info['best_overall_on_validation']} "
            f"({info['winner_gap_to_best_overall']:.3f} average precision higher)")
    if info["winner_rule"].startswith("best never-lowers-risk"):
        note += (". It is not eligible because adding a risk signal can lower its score, "
                 "which a live demo or an attacker can expose.")
    return note


def _write_report(out, summary, per_type, loao, pres, hyb, rel, info):
    keep = ["model", "avg_precision", "roc_auc", "recall_at_1pct", "recall_at_5pct",
            "recall_takeover_at_5pct", "recall_manipulation_at_5pct",
            "value_caught_at_5pct", "genuine_flagged_at_5pct", "monotonic_violation_rate",
            "decision_lost_rate", "latency_ms_p50"]
    n = summary[summary.scenario == "normal"].sort_values("val_avg_precision", ascending=False)
    e = summary[summary.scenario == "evasive"].set_index("model").loc[n.model]
    parts = [
        "# Model benchmark on synthetic data v2",
        "",
        "All rows are synthetic (configs/data/v2.yaml). These numbers compare models under "
        "the simulator's assumptions; they are not real-world fraud rates.",
        "",
        f"- Winner (selected on validation seeds only): **{info['winner']}** with the rules "
        f"floor from {info['winner_floor_from']} points",
        f"- Rule: {info['winner_rule']}.",
        _overall_note(info),
        f"- Test attack share: {info['attack_share_test']:.2%}; rows: {info['rows']}",
        f"- Seeds: train {info['train_seeds']}, validation {info['validation_seeds']}, "
        f"test {info['test_seeds']}",
        "- Budget X% = threshold set on validation so X% of genuine payments get a check.",
        "- monotonic_violation_rate: share of tests where switching a risk signal ON lowered "
        "the score at all. decision_lost_rate: share where that drop removed a 5%-budget "
        "flag (changed the decision).",
        "",
        "## Test seeds, normal attacks (sorted by validation average precision)",
        _md(n[keep]),
        "",
        "## Test seeds, fully evasive attacks",
        _md(e.reset_index()[keep]),
        "",
        "## Recall per attack type at 5% budget (normal)",
        _md(per_type[per_type.scenario == "normal"].drop(columns="scenario")),
    ]
    if len(loao):
        parts += ["", "## Leave one attack type out (recall on the unseen type at 5% budget)",
                  _md(loao.pivot(index="model", columns="held_out_type",
                                 values="recall_at_5pct").reset_index())]
    parts += [
        "", "## Deployed system: model + rules floor (test seeds, sorted by validation AP)",
        "`floor from N`: the rules override the model when their score is >= N points "
        "(0 = always the higher of the two).", "",
        _md(hyb.sort_values(["scenario", "val_avg_precision"], ascending=[False, False])[[
            "system", "scenario", "val_avg_precision", "avg_precision", "recall_at_1pct",
            "recall_at_5pct", "value_caught_at_5pct", "monotonic_violation_rate",
            "decision_lost_rate"]]),
        "", "## Winner calibration on test (isotonic, fitted on validation)",
        f"Brier raw {info['calibration']['brier_raw']:.5f} -> calibrated "
        f"{info['calibration']['brier_calibrated']:.5f}", "", _md(rel),
        "", "## Hand-written scenarios (risk x 100)", _md(pres, ".0f"),
    ]
    (out / "report.md").write_text("\n".join(parts) + "\n", encoding="utf-8")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, default=Path("results/benchmark_v2"))
    ap.add_argument("--quick", action="store_true", help="small smoke run")
    ap.add_argument("--skip-loao", action="store_true", help="skip leave-one-type-out")
    ap.add_argument("--models", nargs="*", help="only these candidate names")
    ap.add_argument("--data-config", type=Path, default=DEFAULT_DATA_CONFIG)
    a = ap.parse_args(argv)
    info = run(a.out, a.quick, a.skip_loao, a.models, a.data_config)
    print(json.dumps({"winner": info["winner"], "seconds": info["seconds"]}))


if __name__ == "__main__":
    main()
