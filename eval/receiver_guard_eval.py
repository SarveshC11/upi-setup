"""Check layer 2 (manipulation bit + receiving-account guard) on VALIDATION seeds.

    python -m eval.receiver_guard_eval --out results/receiver_guard_v1
    python -m eval.receiver_guard_eval --out /tmp/rg --quick

What it does
    1. Trains the chosen risk model (configs/model/risk_v3.yaml) on the train seeds and sets
       its tier thresholds on the validation seeds, exactly like baselines/train_risk_model.py.
    2. For each validation seed (one simulated period each): computes the manipulation bit for
       every payment and replays all payments through the guard in time order.
    3. Reports what reaches the mules, what is held on arrival, and what honest accounts are
       wrongly held, for the configured guard and for a small grid of guard settings.

Test seeds are not used: they are kept for the policy comparison (step 3). "Held on arrival"
here counts only money arriving AFTER the guard trips; holding money already received but not
yet forwarded (following the hops) is simulated in step 3.
"""
from __future__ import annotations

import argparse
import itertools
import json
import time
from pathlib import Path

import numpy as np
import pandas as pd

from baselines.models_v2 import candidates, fit, predict_risk
from baselines.train_risk_model import load_model_config, tier_thresholds
from policy.receiver_guard import (
    load_layer2_config,
    manipulation_bit,
    manipulation_context,
    run_guard,
    run_guard_v2,
)
from sim.generate_v2 import generate_hops, generate_outflows, generate_v2, load_data_config
from sim.rng import make_side_rng

ROOT = Path(__file__).resolve().parents[1]
# guard v2 settings tried on the guard-validation periods
GRID_V2 = {"score_threshold": [1.0, 2.0], "min_flagged_share": [0.3, 0.5],
           "min_pass_through": [0.5, 0.7], "window_hours": [24.0, 48.0]}
WATCH_KEYS = {"score_threshold", "min_flagged_share", "min_flagged_payers"}


def evaluate_world(df: pd.DataFrame, bits: np.ndarray, guard_cfg, abuse_scenario: str,
                   lookalikes: tuple[str, ...] = ()) -> dict:
    """Run the guard on one simulated period and measure it. Labels are used ONLY here."""
    g = run_guard(df[["payer_id", "payee_id", "ts_minutes", "amount"]], bits, guard_cfg)
    att = (df["kind"] == "attack").to_numpy()
    honest = ~att
    amt = df["amount"].to_numpy(float)
    held = g["held"].to_numpy()

    mule_ids = set(df.loc[att, "payee_id"])
    tripped_ids = set(df.loc[g["trips"].to_numpy(), "payee_id"])
    mules = df[att].groupby("payee_id")
    mule_age = mules["payee_age_days"].first()
    aged = set(mule_age.index[mule_age > 365])

    # victims (distinct payers) a mule had received from before it tripped
    before = []
    for _pid, rows in mules:
        rows = rows.assign(held=held[df.index.get_indexer(rows.index)])
        if rows["held"].any():
            first = rows.loc[rows["held"], "ts_minutes"].min()
            before.append(rows.loc[rows["ts_minutes"] < first, "payer_id"].nunique())

    honest_ids = set(df.loc[honest, "payee_id"]) - mule_ids
    abuse_ids = set(df.loc[(df["scenario"] == abuse_scenario).to_numpy(), "payee_id"])
    look_ids = set(df.loc[df["scenario"].isin(lookalikes).to_numpy(), "payee_id"])
    # "ordinary" honest accounts exclude look-alikes and troublemaker targets (counted apart)
    honest_ids = honest_ids - look_ids - abuse_ids
    mixed_ids = {p for p in mule_ids if (df.loc[df["payee_id"] == p, "kind"] == "legit").any()}

    def held_share(mask):
        return float(amt[mask & held].sum() / max(1.0, amt[mask].sum()))

    young_mask = att & ~df["payee_id"].isin(aged).to_numpy()
    aged_mask = att & df["payee_id"].isin(aged).to_numpy()
    return {
        "mules": len(mule_ids),
        "mules_tripped_pct": 100 * len(mule_ids & tripped_ids) / max(1, len(mule_ids)),
        "aged_mules_tripped_pct": 100 * len(aged & tripped_ids) / max(1, len(aged)),
        "scam_money_held_on_arrival_pct": 100 * held_share(att),
        "young_mule_money_held_pct": 100 * held_share(young_mask),
        "aged_mule_money_held_pct": 100 * held_share(aged_mask),
        "victims_before_trip_median": float(np.median(before)) if before else np.nan,
        "honest_accounts_held": len(honest_ids & tripped_ids),
        "honest_accounts_total": len(honest_ids),
        "honest_payments_held_pct": 100 * float(held[honest].mean()),
        "abuse_targets_held": len(abuse_ids & tripped_ids),
        "abuse_targets_total": len(abuse_ids),
        "lookalike_accounts_held": len(look_ids & tripped_ids),
        "lookalike_accounts_total": len(look_ids),
        "mixed_mules_tripped_pct": 100 * len(mixed_ids & tripped_ids) / max(1, len(mixed_ids)),
        "honest_payments_at_mules_held": int((honest & held
                                              & df["payee_id"].isin(mule_ids).to_numpy()).sum()),
    }


def evaluate_world_v2(df: pd.DataFrame, bits: np.ndarray, outflows: pd.DataFrame, guard_cfg,
                      hold_cfg, assume, abuse_scenario: str, lookalikes: tuple[str, ...],
                      seed: int) -> dict:
    """Guard v2 on one period: what money gets stuck at mules, what honest people feel."""
    inc, outg = run_guard_v2(df[["payer_id", "payee_id", "ts_minutes", "amount"]], bits,
                             outflows[["account", "ts_minutes", "amount"]], guard_cfg, hold_cfg)
    att = (df["kind"] == "attack").to_numpy()
    amt = df["amount"].to_numpy(float)
    mule_ids = set(df.loc[att, "payee_id"])
    per_mule = df[att].groupby("payee_id")
    aged = set(per_mule["payee_age_days"].first().pipe(lambda a: a.index[a > 365]))
    mixed = {p for p in mule_ids if (df.loc[df["payee_id"] == p, "kind"] == "legit").any()}
    rented = aged | mixed

    o = outflows.assign(paused=outg["paused"].to_numpy())
    # a rented real person may pass the identity check (decided once per account)
    rng = make_side_rng(seed, 31)
    passes = {a: bool(rng.random() < assume.rented_mule_kyc_pass) for a in sorted(rented)}
    mh = o[o["source"] == "mule_hop"]
    released = mh["account"].map(lambda a: passes.get(a, False)).to_numpy(bool)
    stopped_idx = mh.loc[mh["paused"].to_numpy() & ~released, "payment_index"].to_numpy()
    stopped = np.zeros(len(df), bool)
    stopped[df.index.get_indexer(stopped_idx)] = True

    def stopped_pct(mask):
        return 100 * float(amt[mask & stopped].sum() / max(1.0, amt[mask].sum()))

    in_set = df["payee_id"].isin
    honest_pause = o[(o["source"] == "honest") & o["paused"]]
    look_ids = set(df.loc[df["scenario"].isin(lookalikes).to_numpy(), "payee_id"])
    abuse_ids = set(df.loc[(df["scenario"] == abuse_scenario).to_numpy(), "payee_id"])
    paused_accts = set(honest_pause["account"])
    ordinary_paused = paused_accts - look_ids - abuse_ids
    return {
        "scam_money_stopped_pct": stopped_pct(att),
        "young_mule_money_stopped_pct": stopped_pct(att & ~in_set(rented).to_numpy()),
        "aged_mule_money_stopped_pct": stopped_pct(att & in_set(aged).to_numpy()),
        "mixed_mule_money_stopped_pct": stopped_pct(att & in_set(mixed).to_numpy()),
        "mules_with_money_stopped_pct": 100 * len(set(df.loc[stopped, "payee_id"]))
        / max(1, len(mule_ids)),
        "mules_watched_pct": 100 * len(set(df.loc[inc["starts_watch"].to_numpy(), "payee_id"])
                                       & mule_ids) / max(1, len(mule_ids)),
        "ordinary_honest_accounts_paused": len(ordinary_paused),
        "lookalike_accounts_paused": len(paused_accts & look_ids),
        "lookalike_accounts_total": len(look_ids),
        "abuse_targets_paused": len(paused_accts & abuse_ids),
        "abuse_targets_total": len(abuse_ids),
        "honest_transfers_paused": len(honest_pause),
        "honest_delay_minutes_total": len(honest_pause) * assume.honest_release_minutes,
        "honest_transfers_total": int((o["source"] == "honest").sum()),
    }


def run(out: Path, quick: bool = False) -> dict:
    t0 = time.time()
    out.mkdir(parents=True, exist_ok=True)
    mcfg = load_model_config()
    dcfg = load_data_config(ROOT / mcfg.data_config)
    l2 = load_layer2_config()
    rows = 8000 if quick else None
    tr_seeds = dcfg.seeds.train[:2] if quick else list(dcfg.seeds.train)

    cand = next(c for c in candidates() if c.name == mcfg.candidate)
    train = pd.concat([generate_v2(dcfg, s, genuine_rows=rows) for s in tr_seeds],
                      ignore_index=True)
    model = fit(cand, train)
    val = pd.concat([generate_v2(dcfg, s, genuine_rows=rows) for s in dcfg.seeds.validation],
                    ignore_index=True)
    world_seeds = dcfg.seeds.guard_validation[:3] if quick else dcfg.seeds.guard_validation
    worlds = {s: generate_v2(dcfg, s, genuine_rows=rows) for s in world_seeds}
    look = tuple(dcfg.network.lookalike_scenarios)
    vrisk = predict_risk(cand, model, val)
    thr = tier_thresholds(vrisk[(val["kind"] == "legit").to_numpy()], mcfg.tier_budgets)

    # ---- the bit
    bit_rows, bits_by_seed = [], {}
    for s, df in worlds.items():
        risk = predict_risk(cand, model, df)
        bits = manipulation_bit(df, risk, l2.manipulation_bit, thr)
        bits_by_seed[s] = bits
        ctx = manipulation_context(df, l2.manipulation_bit)
        groups = {
            "honest (ordinary)": ((df["kind"] == "legit") & (df["scenario"] != dcfg.abuse.scenario)
                                  & ~df["scenario"].isin(look)),
            "honest (look-alike payers)": df["scenario"].isin(look),
            "honest (troublemakers)": df["scenario"] == dcfg.abuse.scenario,
            "takeover attacks": df["attack_category"] == "takeover",
            "manipulation attacks": df["attack_category"] == "manipulation",
        }
        for name, m in groups.items():
            m = m.to_numpy()
            bit_rows.append({"seed": s, "group": name, "payments": int(m.sum()),
                             "context_pct": 100 * ctx[m].mean() if m.any() else np.nan,
                             "bit_pct": 100 * bits[m].mean() if m.any() else np.nan})
    bit_table = (pd.DataFrame(bit_rows).groupby("group", sort=False)
                 [["payments", "context_pct", "bit_pct"]].mean().round(2).reset_index())
    per_type = []
    for s, df in worlds.items():
        att = df[df["kind"] == "attack"].assign(bit=bits_by_seed[s][(df["kind"] == "attack")
                                                                    .to_numpy()])
        per_type.append(att.groupby("attack_type")["bit"].mean() * 100)
    per_type = pd.concat(per_type, axis=1).mean(axis=1).round(1).rename("bit_pct")

    # ---- the guard, as configured
    main = pd.DataFrame([{"seed": s, **evaluate_world(df, bits_by_seed[s], l2.receiver_guard,
                                                      dcfg.abuse.scenario, look)}
                         for s, df in worlds.items()])
    main_mean = main.mean(numeric_only=True).round(2)
    main_range = main.agg(["min", "max"]).round(2)

    # ---- guard v2 (watch + pause fast pass-through), as configured
    flows = {s: generate_outflows(dcfg, df, generate_hops(dcfg, df, s), s)
             for s, df in worlds.items()}
    assume = l2.simulation_assumptions

    def v2(gcfg, hcfg):
        return pd.DataFrame([{"seed": s, **evaluate_world_v2(
            df, bits_by_seed[s], flows[s], gcfg, hcfg, assume, dcfg.abuse.scenario, look, s)}
            for s, df in worlds.items()])

    main2 = v2(l2.receiver_guard, l2.outflow_hold)
    main2_mean = main2.mean(numeric_only=True).round(2)
    main2_range = main2.agg(["min", "max"]).round(2)

    # ---- a small grid of guard v2 settings (guard-validation periods only)
    grid_rows = []
    keys = list(GRID_V2)
    for values in itertools.product(*GRID_V2.values()):
        over = dict(zip(keys, values, strict=True))
        gcfg = l2.receiver_guard.model_copy(update={k: v for k, v in over.items()
                                                    if k in WATCH_KEYS})
        hcfg = l2.outflow_hold.model_copy(update={k: v for k, v in over.items()
                                                  if k not in WATCH_KEYS})
        res = v2(gcfg, hcfg)
        wrong = (res["ordinary_honest_accounts_paused"] + res["lookalike_accounts_paused"]
                 + res["abuse_targets_paused"])
        grid_rows.append({**over, **res.mean(numeric_only=True).round(2).to_dict(),
                          "honest_accounts_paused_per_period": round(float(wrong.mean()), 2)})
    grid = pd.DataFrame(grid_rows)

    bit_table.to_csv(out / "bit_rates.csv", index=False)
    per_type.to_csv(out / "bit_rate_per_attack_type.csv")
    main.to_csv(out / "guard_v1_per_period.csv", index=False)
    main2.to_csv(out / "guard_v2_per_period.csv", index=False)
    grid.to_csv(out / "guard_v2_grid.csv", index=False)
    info = {"validation_seeds": list(dcfg.seeds.validation), "train_seeds": tr_seeds,
            "guard_periods": list(world_seeds),
            "quick": quick, "tier_thresholds": thr,
            "guard": l2.receiver_guard.model_dump(), "bit": l2.manipulation_bit.model_dump(),
            "outflow_hold": l2.outflow_hold.model_dump(),
            "simulation_assumptions": assume.model_dump(),
            "seconds": round(time.time() - t0, 1)}
    (out / "run_info.json").write_text(json.dumps(info, indent=2, default=float))
    _report(out, bit_table, per_type, main_mean, main_range, main2_mean, main2_range, grid, info)
    return {"guard_v1": main_mean.to_dict(), "guard_v2": main2_mean.to_dict(),
            "seconds": info["seconds"]}


def _md(df: pd.DataFrame) -> str:
    cols = list(df.columns)
    lines = ["| " + " | ".join(map(str, cols)) + " |", "|" + "---|" * len(cols)]
    for _, r in df.iterrows():
        lines.append("| " + " | ".join(f"{v:.2f}" if isinstance(v, float) else str(v)
                                         for v in r) + " |")
    return "\n".join(lines)


def _report(out, bit_table, per_type, m1, r1, m2, r2, grid, info):
    n = len(info["guard_periods"])

    def rng_(r, col, fmt=".1f"):
        return f"(range {r.loc['min', col]:{fmt}} to {r.loc['max', col]:{fmt}})"

    keep = ["score_threshold", "min_flagged_share", "min_pass_through", "window_hours",
            "scam_money_stopped_pct", "aged_mule_money_stopped_pct",
            "mixed_mule_money_stopped_pct", "honest_accounts_paused_per_period",
            "lookalike_accounts_paused", "abuse_targets_paused", "honest_transfers_paused"]
    parts = [
        "# Layer 2 check: manipulation bit + receiving-account guard",
        "",
        f"Synthetic data only. {n} simulated two-week periods (seeds {info['guard_periods']}); "
        "test seeds untouched. Averages per period, range across periods in brackets.",
        "",
        "## The bit: share of payments flagged",
        _md(bit_table), "",
        "Per attack type (% flagged):", "",
        _md(per_type.reset_index()), "",
        "## Guard v1: hold all incoming money once tripped (for comparison)",
        f"- Scam money held on arrival: {m1['scam_money_held_on_arrival_pct']:.1f}% "
        f"{rng_(r1, 'scam_money_held_on_arrival_pct')}",
        f"- Honest look-alike accounts held: **{m1['lookalike_accounts_held']:.1f}** of "
        f"{m1['lookalike_accounts_total']:.0f} per period",
        f"- Troublemaker-targeted shops held: {m1['abuse_targets_held']:.1f} of "
        f"{m1['abuse_targets_total']:.0f}; ordinary honest accounts held: "
        f"{m1['honest_accounts_held']:.2f}",
        "",
        "## Guard v2: quiet watch, pause only fast pass-through, release by identity check",
        f"- Settings: watch {info['guard']}, pause {info['outflow_hold']}",
        f"- Assumptions: {info['simulation_assumptions']}",
        f"- Mule accounts put on watch: {m2['mules_watched_pct']:.1f}%",
        f"- **Scam money stuck at the mule (never moved on): "
        f"{m2['scam_money_stopped_pct']:.1f}%** {rng_(r2, 'scam_money_stopped_pct')}",
        f"  - young mules {m2['young_mule_money_stopped_pct']:.1f}%, rented old mules "
        f"{m2['aged_mule_money_stopped_pct']:.1f}%, mixed-use mules "
        f"{m2['mixed_mule_money_stopped_pct']:.1f}%",
        f"- Mule accounts with some money stopped: {m2['mules_with_money_stopped_pct']:.1f}%",
        f"- Honest accounts that met a pause, per period: ordinary "
        f"**{m2['ordinary_honest_accounts_paused']:.1f}** "
        f"{rng_(r2, 'ordinary_honest_accounts_paused', '.0f')}, look-alikes "
        f"**{m2['lookalike_accounts_paused']:.1f}** of {m2['lookalike_accounts_total']:.0f} "
        f"{rng_(r2, 'lookalike_accounts_paused', '.0f')}, troublemaker targets "
        f"**{m2['abuse_targets_paused']:.1f}** of {m2['abuse_targets_total']:.0f}",
        f"- Honest transfers paused: {m2['honest_transfers_paused']:.1f} of "
        f"{m2['honest_transfers_total']:.0f} per period, each released after the identity "
        f"check (about {info['simulation_assumptions']['honest_release_minutes']:.0f} min)",
        "",
        "## Guard v2 settings grid (guard-validation periods)",
        _md(grid[keep].sort_values(["honest_accounts_paused_per_period",
                                    "scam_money_stopped_pct"], ascending=[True, False])),
    ]
    (out / "report.md").write_text("\n".join(parts) + "\n", encoding="utf-8")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, default=Path("results/receiver_guard_v1"))
    ap.add_argument("--quick", action="store_true")
    a = ap.parse_args(argv)
    print(json.dumps(run(a.out, a.quick), indent=2, default=float))


if __name__ == "__main__":
    main()
