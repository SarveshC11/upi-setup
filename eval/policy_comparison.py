"""Step 3: compare anti-scam policies on the untouched TEST seeds (the headline result).

    python -m eval.policy_comparison --out results/policy_comparison
    python -m eval.policy_comparison --out /tmp/pc --quick

For every scam payment we ask one question: is the money stopped before it is cashed out?
For honest people we count every delay, hold or pause a policy causes.

Policies
    today            freeze only after a victim complains (+ processing delay), along the chain
    cooling_4h       4-hour delay on a first payment above Rs 2,000 to a new person
    cooling_rbi_1h   1-hour delay on payments above Rs 10,000 to a new person
    sender_model     layer 1 only: the risk model's tier (step-up / hold / block) at the payer
    guard            layer 2 only: watch + pause fast pass-through at the receiving account
    guard_follow     guard + follow the hop: once a mule's transfer is stopped, money it already
                     passed on and that is still in the next account is held there too
    guard_follow_watch  guard + follow the hop from the moment the account goes ON WATCH (the
                     most aggressive tracing: shows the most tracing could ever add)
    guard_follow_today  guard_follow + complaints; a watched account is frozen as soon as
                     anyone reports
    full_system      sender_model + guard_follow + complaints (what this project proposes)

Assumptions live in configs/model/policy_comparison.yaml and configs/model/receiver_guard.yaml.
The model is trained on train seeds and its tiers set on validation seeds; nothing here is
tuned on the test seeds.
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import pandas as pd
import yaml

from baselines.models_v2 import candidates, fit, predict_risk
from baselines.train_risk_model import load_model_config, risk_to_tier, tier_thresholds
from common.config import load_config
from policy.engine import score_frame
from policy.receiver_guard import load_layer2_config, manipulation_bit, run_guard_v2
from sim.generate_v2 import generate_hops, generate_outflows, generate_v2, load_data_config
from sim.rng import make_side_rng

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / "configs" / "model" / "policy_comparison.yaml"
POLICIES = ("today", "cooling_4h", "cooling_rbi_1h", "sender_model", "guard", "guard_follow",
            "guard_follow_watch", "guard_follow_today", "full_system")
LABELS = {
    "today": "Today: freeze after a complaint",
    "cooling_4h": "4-hour delay, first payment > Rs 2,000",
    "cooling_rbi_1h": "1-hour delay, payments > Rs 10,000",
    "sender_model": "Layer 1 only: risk model at the payer",
    "guard": "Layer 2 only: receiving-account guard",
    "guard_follow": "Guard + follow the hop",
    "guard_follow_watch": "Guard + follow the hop from watch (upper bound)",
    "guard_follow_today": "Guard + follow the hop + complaints",
    "full_system": "Full system: layer 1 + guard + follow + complaints",
}


def prepare_world(seed, dcfg, cand, model, thr, l2, rules, quick_rows=None) -> dict:
    """Everything about one test period that does not depend on the policy assumptions."""
    df = generate_v2(dcfg, seed, genuine_rows=quick_rows)
    hops = generate_hops(dcfg, df, seed)
    flows = generate_outflows(dcfg, df, hops, seed)
    risk = predict_risk(cand, model, df)
    tier = risk_to_tier(risk, thr).astype(object)
    weights, cap, bands, floor = rules
    tier[score_frame(df, weights, cap, bands) >= floor] = "3"     # rules floor
    bits = manipulation_bit(df, risk, l2.manipulation_bit, thr)
    inc, outg = run_guard_v2(df[["payer_id", "payee_id", "ts_minutes", "amount"]], bits,
                             flows[["account", "ts_minutes", "amount"]],
                             l2.receiver_guard, l2.outflow_hold)
    chain = hops.groupby("payment_index").agg(first_hop=("ts_minutes", "min"),
                                              cashout=("ts_minutes", "max"),
                                              layers=("layer", "max"))
    rng = make_side_rng(seed, 41)
    return {"seed": seed, "df": df, "flows": flows.assign(paused=outg["paused"].to_numpy()),
            "tier": tier, "watch_start": df.loc[inc["starts_watch"].to_numpy()]
            .groupby("payee_id")["ts_minutes"].min(),
            "chain": chain, "u_cool": rng.random(len(df)), "u_sender": rng.random(len(df)),
            "u_report": rng.random(len(df))}


def outcomes(w: dict, pc: dict, l2, dcfg, report_scale=1.0, kyc_pass=None,
             manip_cancel=None, sender_scale=1.0) -> list[dict]:
    """Per policy: share of scam money stopped, and the friction for honest people."""
    df, tier, chain = w["df"], w["tier"], w["chain"]
    att = (df["kind"] == "attack").to_numpy()
    honest = ~att
    amt = df["amount"].to_numpy(float)
    cat = df["attack_category"].to_numpy()
    idx = np.flatnonzero(att)
    cashout = chain["cashout"].reindex(df.index[idx]).to_numpy()

    # --- complaints (today's process), optionally sped up for watched accounts
    reported = df["reported"].to_numpy(bool) & (w["u_report"] < report_scale)
    report_t = df["ts_minutes"].to_numpy(float) + df["report_delay_hours"].fillna(0).to_numpy() * 60
    proc = pc["complaint_processing_hours"] * 60
    rep = pd.DataFrame({"payee": df["payee_id"].to_numpy()[reported],
                        "t": report_t[reported]}).groupby("payee")["t"].min()

    def complaint_stop(fast_watched: bool) -> np.ndarray:
        stop = np.zeros(len(df), bool)
        payee = df["payee_id"].to_numpy()[idx]
        first_report = rep.reindex(payee).to_numpy()
        freeze = first_report + proc
        if fast_watched:
            watched_at = w["watch_start"].reindex(payee).to_numpy()
            fast = ~np.isnan(watched_at) & (watched_at <= first_report)
            freeze = np.where(fast, first_report, freeze)
        stop[idx] = ~np.isnan(freeze) & (freeze < cashout)
        return stop

    # --- cooling-off rules
    cancel = dict(pc["cooling_off"]["cancel_prob"])
    if manip_cancel is not None:
        cancel["manipulation"] = manip_cancel
    cancel_p = np.array([cancel.get(c, 0.0) if isinstance(c, str) else 0.0 for c in cat])
    new_payee = df["new_payee"].to_numpy(bool)

    def cooling(rule: str) -> tuple[np.ndarray, np.ndarray]:
        r = pc["cooling_off"][rule]
        hit = new_payee & (amt > r["min_amount"])
        return att & hit & (w["u_cool"] < cancel_p), honest & hit

    # --- sender-side tiers
    sp = pc["sender_stop_prob"]
    p_stop = sender_scale * np.array([sp[c][t] if isinstance(c, str) and t in sp[c] else 0.0
                                      for c, t in zip(cat, tier, strict=True)])
    sender_stop = att & (w["u_sender"] < p_stop)

    # --- receiving-account guard (pauses released by rented accounts passing the ID check)
    kyc = l2.simulation_assumptions.rented_mule_kyc_pass if kyc_pass is None else kyc_pass
    mules = df[att].groupby("payee_id")
    aged = set(mules["payee_age_days"].first().pipe(lambda a: a.index[a > 365]))
    mixed = set(df.loc[df["payee_id"].isin(set(df.loc[att, "payee_id"])) & honest, "payee_id"])
    rented = aged | mixed
    krng = make_side_rng(w["seed"], 31)
    passes = {a: bool(krng.random() < kyc) for a in sorted(rented)}
    f = w["flows"]
    mh = f[(f["source"] == "mule_hop") & f["paused"]]
    keep = ~mh["account"].map(lambda a: passes.get(a, False)).to_numpy(bool)
    guard_stop = np.zeros(len(df), bool)
    guard_stop[df.index.get_indexer(mh.loc[keep, "payment_index"].to_numpy())] = True
    hp = f[(f["source"] == "honest") & f["paused"]]
    honest_out = int((f["source"] == "honest").sum())

    # follow the hop: from the moment a mule's transfer is stopped, money it already passed on
    # that has not reached a cash-out is held in the next account. Only chains with 2+ hops
    # can be caught this way (a single hop goes straight to cash-out).
    stop_time = mh.loc[keep].groupby("account")["ts_minutes"].min()
    first_hop = chain["first_hop"].reindex(df.index[idx]).to_numpy()
    layers = chain["layers"].reindex(df.index[idx]).to_numpy()
    t_stop = stop_time.reindex(df["payee_id"].to_numpy()[idx]).to_numpy()
    follow = np.zeros(len(df), bool)
    follow[idx] = (~np.isnan(t_stop) & (first_hop < t_stop) & (cashout > t_stop)
                   & (layers >= 2))
    follow &= ~guard_stop
    t_watch = w["watch_start"].reindex(df["payee_id"].to_numpy()[idx]).to_numpy()
    follow_w = np.zeros(len(df), bool)
    follow_w[idx] = (~np.isnan(t_watch) & (first_hop < t_watch) & (cashout > t_watch)
                     & (layers >= 2))
    follow_w = (follow_w | follow) & ~guard_stop

    # where was each scam rupee when its mule first went on watch?
    ts_pay = df["ts_minutes"].to_numpy(float)[idx]
    a_idx = amt[idx]
    watched = ~np.isnan(t_watch)
    before = watched & (ts_pay < t_watch)
    location = {
        "mule_never_watched": a_idx[~watched].sum(),
        "arrived_after_watch": a_idx[watched & ~before].sum(),
        "before_watch_already_cashed_out": a_idx[before & (cashout <= t_watch)].sum(),
        "before_watch_in_next_account": a_idx[before & (first_hop < t_watch)
                                              & (cashout > t_watch)].sum(),
        "before_watch_still_at_mule": a_idx[before & (first_hop >= t_watch)].sum(),
    }
    tot = max(1.0, a_idx.sum())
    location = {f"where_{k}_pct": 100 * v / tot for k, v in location.items()}

    look = set(dcfg.network.lookalike_scenarios)
    look_ids = set(df.loc[df["scenario"].isin(look).to_numpy(), "payee_id"])
    abuse_ids = set(df.loc[(df["scenario"] == dcfg.abuse.scenario).to_numpy(), "payee_id"])
    paused_ids = set(hp["account"])

    today = complaint_stop(False)
    fast_today = complaint_stop(True)
    c4, c4_h = cooling("first_payment_4h")
    c1, c1_h = cooling("rbi_1h")
    n_h = honest.sum()
    t = np.asarray(tier)
    step_up = honest & (t == "1")
    hold_block = honest & ((t == "2") | (t == "3"))
    guard_h = {"honest_transfers_paused_per_1000": 1000 * len(hp) / max(1, honest_out),
               "honest_accounts_paused": len(paused_ids),
               "lookalike_accounts_paused": len(paused_ids & look_ids),
               "abuse_target_accounts_paused": len(paused_ids & abuse_ids),
               "ordinary_accounts_paused": len(paused_ids - look_ids - abuse_ids)}
    policies = {
        "today": (today, {}),
        "cooling_4h": (c4 | today, {"honest_payments_delayed_per_1000": 1000 * c4_h.sum() / n_h,
                                    "delay_hours_each": pc["cooling_off"]["first_payment_4h"]
                                    ["delay_hours"]}),
        "cooling_rbi_1h": (c1 | today, {"honest_payments_delayed_per_1000":
                                        1000 * c1_h.sum() / n_h,
                                        "delay_hours_each": pc["cooling_off"]["rbi_1h"]
                                        ["delay_hours"]}),
        "sender_model": (sender_stop | today,
                         {"honest_step_up_per_1000": 1000 * step_up.sum() / n_h,
                          "honest_hold_or_block_per_1000": 1000 * hold_block.sum() / n_h}),
        "guard": (guard_stop | today, guard_h),
        "guard_follow": (guard_stop | follow | today, guard_h),
        "guard_follow_watch": (guard_stop | follow_w | today, guard_h),
        "guard_follow_today": (guard_stop | follow | fast_today, guard_h),
        "full_system": (sender_stop | guard_stop | follow | fast_today,
                        {"honest_step_up_per_1000": 1000 * step_up.sum() / n_h,
                         "honest_hold_or_block_per_1000": 1000 * hold_block.sum() / n_h,
                         **guard_h}),
    }
    abuse_h = {"abuse_targets_total": len(abuse_ids),
               "lookalike_accounts_total": len(look_ids)}
    rows = []
    for name, (stop, friction) in policies.items():
        if name.startswith("guard") or name == "full_system":
            friction = {**friction, **abuse_h}
        if name == "guard":
            friction = {**friction, **location}
        row = {"seed": w["seed"], "policy": name,
               "scam_money_stopped_pct": 100 * amt[att & stop].sum() / amt[att].sum()}
        for c in ("takeover", "manipulation"):
            m = att & (cat == c)
            row[f"{c}_money_stopped_pct"] = 100 * amt[m & stop].sum() / max(1.0, amt[m].sum())
        rows.append({**row, **friction})
    return rows


def run(out: Path, quick: bool = False) -> dict:
    t0 = time.time()
    out.mkdir(parents=True, exist_ok=True)
    pc = yaml.safe_load(CONFIG.read_text(encoding="utf-8"))
    mcfg = load_model_config()
    dcfg = load_data_config(ROOT / mcfg.data_config)
    l2 = load_layer2_config()
    pol = load_config().policy
    rules = (pol.weights.model_dump(), pol.score_cap,
             (pol.amount_bands.mid_low, pol.amount_bands.mid_high), mcfg.rules_floor_from)
    rows_n = 8000 if quick else None
    tr = dcfg.seeds.train[:2] if quick else list(dcfg.seeds.train)
    te = dcfg.seeds.test[:2] if quick else list(dcfg.seeds.test)

    cand = next(c for c in candidates() if c.name == mcfg.candidate)
    model = fit(cand, pd.concat([generate_v2(dcfg, s, genuine_rows=rows_n) for s in tr],
                                ignore_index=True))
    val = pd.concat([generate_v2(dcfg, s, genuine_rows=rows_n) for s in dcfg.seeds.validation],
                    ignore_index=True)
    vr = predict_risk(cand, model, val)
    thr = tier_thresholds(vr[(val["kind"] == "legit").to_numpy()], mcfg.tier_budgets)
    worlds = [prepare_world(s, dcfg, cand, model, thr, l2, rules, rows_n) for s in te]

    main = pd.DataFrame([r for w in worlds for r in outcomes(w, pc, l2, dcfg)])
    summary = main.groupby("policy", sort=False).agg(["mean", "min", "max"]).round(2)
    summary = summary.reindex(POLICIES)

    sens = []
    s_cfg = pc["sensitivity"]
    for scale in s_cfg["report_prob_scale"]:
        for kyc in s_cfg["rented_mule_kyc_pass"]:
            for mc in s_cfg["manipulation_cancel_prob"]:
                for ss in s_cfg["sender_stop_scale"]:
                    res = pd.DataFrame([r for w in worlds
                                        for r in outcomes(w, pc, l2, dcfg, scale, kyc, mc, ss)])
                    m = res.groupby("policy")["scam_money_stopped_pct"].mean()
                    sens.append({"report_prob_scale": scale, "rented_mule_kyc_pass": kyc,
                                 "manipulation_cancel_prob": mc, "sender_stop_scale": ss,
                                 **{p: round(m[p], 1) for p in POLICIES}})
    sens = pd.DataFrame(sens)

    main.to_csv(out / "per_period.csv", index=False)
    summary.to_csv(out / "summary.csv")
    sens.to_csv(out / "sensitivity.csv", index=False)
    info = {"test_seeds": te, "train_seeds": tr, "quick": quick, "tier_thresholds": thr,
            "assumptions": pc, "guard": l2.model_dump(), "seconds": round(time.time() - t0, 1)}
    (out / "run_info.json").write_text(json.dumps(info, indent=2, default=float))
    _report(out, summary, sens, info)
    _chart(out, summary)
    return {"seconds": info["seconds"],
            "money_stopped": summary[("scam_money_stopped_pct", "mean")].to_dict()}


THIS_PROJECT = {"sender_model", "guard", "guard_follow", "guard_follow_watch",
                "guard_follow_today", "full_system"}


def _chart(out: Path, s: pd.DataFrame) -> None:
    """Static slide chart: scam money stopped per policy, range across test periods."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    ink, ink2, grid = "#191919", "#666666", "#e5e5e5"
    ours, context = "#257de0", "#a6a6a6"            # palette slot 1; neutral for context
    order = list(POLICIES)[::-1]                      # first policy at the top
    mean = s[("scam_money_stopped_pct", "mean")].reindex(order)
    lo = s[("scam_money_stopped_pct", "min")].reindex(order)
    hi = s[("scam_money_stopped_pct", "max")].reindex(order)
    colors = [ours if p in THIS_PROJECT else context for p in order]

    fig, ax = plt.subplots(figsize=(9, 5.2), dpi=200)
    y = np.arange(len(order))
    ax.barh(y, mean, height=0.55, color=colors, edgecolor="white", linewidth=2, zorder=2)
    ax.errorbar(mean, y, xerr=[mean - lo, hi - mean], fmt="none", ecolor=ink2,
                elinewidth=1.2, capsize=3, zorder=3)
    for yi, (m, h) in enumerate(zip(mean, hi, strict=True)):
        ax.text(h + 1.5, yi, f"{m:.0f}%", va="center", fontsize=9, color=ink)
    ax.set_yticks(y, [LABELS[p] for p in order], fontsize=9, color=ink)
    ax.set_xlim(0, 100)
    ax.set_xlabel("Scam money stopped before cash-out (% of rupees; bar = mean, line = range "
                  "across 5 test periods)", fontsize=9, color=ink2)
    ax.xaxis.grid(True, color=grid, zorder=0)
    ax.set_axisbelow(True)
    for side in ("top", "right", "left"):
        ax.spines[side].set_visible(False)
    ax.spines["bottom"].set_color(grid)
    ax.tick_params(axis="x", colors=ink2, labelsize=8)
    ax.tick_params(axis="y", length=0)
    from matplotlib.patches import Patch
    ax.legend(handles=[Patch(color=ours, label="This project"),
                       Patch(color=context, label="Today / proposed rules")],
              loc="upper right", frameon=False, fontsize=9)
    ax.set_title("Synthetic simulation: how much scam money each policy stops", fontsize=11,
                 color=ink, loc="left")
    fig.tight_layout()
    fig.savefig(out / "money_stopped.png", facecolor="white")
    plt.close(fig)


def _fmt(v, nd=1):
    return "-" if pd.isna(v) else f"{v:.{nd}f}"


def _where(s) -> str:
    names = {
        "where_before_watch_already_cashed_out_pct": "Arrived before watch, already cashed out",
        "where_before_watch_in_next_account_pct": "Arrived before watch, in the next account "
                                                  "(what tracing can reach)",
        "where_before_watch_still_at_mule_pct": "Arrived before watch, still at the mule "
                                                "(the guard's pause can reach it)",
        "where_arrived_after_watch_pct": "Arrived after the account was on watch",
        "where_mule_never_watched_pct": "Mule never went on watch",
    }
    rows = ["| Share of scam rupees | % |", "|---|---|"]
    for k, label in names.items():
        if (k, "mean") in s.columns:
            rows.append(f"| {label} | {s.loc['guard', (k, 'mean')]:.1f} |")
    rows.append("")
    rows.append("Tracing can only reach money that is in the next account at the moment the mule "
                "is recognised, and mule rings cash out within hours. The money the guard misses "
                "is mostly at mules it never recognises, or money that left before it did. The "
                "bottleneck is recognising mules earlier and more often, not tracing further.")
    return "\n".join(rows)


def _report(out, s, sens, info):
    def col(name, stat="mean"):
        return s[(name, stat)] if (name, stat) in s.columns else pd.Series(np.nan, s.index)

    lines = [
        "| Policy | Scam money stopped | Range | Takeover | Manipulation | Honest friction |",
        "|---|---|---|---|---|---|",
    ]
    for p in POLICIES:
        fr = []
        if not pd.isna(col("honest_payments_delayed_per_1000")[p]):
            fr.append(f"{_fmt(col('honest_payments_delayed_per_1000')[p])} per 1,000 honest "
                      f"payments delayed {col('delay_hours_each')[p]:.0f} h")
        if not pd.isna(col("honest_step_up_per_1000")[p]):
            fr.append(f"{_fmt(col('honest_step_up_per_1000')[p])} per 1,000 step-up, "
                      f"{_fmt(col('honest_hold_or_block_per_1000')[p])} per 1,000 held/blocked")
        if not pd.isna(col("honest_accounts_paused")[p]):
            fr.append(f"{_fmt(col('honest_accounts_paused')[p])} honest accounts per period "
                      f"had a transfer paused ~15 min (sellers/donations/landlords "
                      f"{_fmt(col('lookalike_accounts_paused')[p])}, troublemaker-targeted shops "
                      f"{_fmt(col('abuse_target_accounts_paused')[p])}, ordinary "
                      f"{_fmt(col('ordinary_accounts_paused')[p])})")
        lines.append(
            f"| {LABELS[p]} | **{_fmt(col('scam_money_stopped_pct')[p])}%** | "
            f"{_fmt(col('scam_money_stopped_pct', 'min')[p])} to "
            f"{_fmt(col('scam_money_stopped_pct', 'max')[p])}% | "
            f"{_fmt(col('takeover_money_stopped_pct')[p])}% | "
            f"{_fmt(col('manipulation_money_stopped_pct')[p])}% | "
            f"{'; '.join(fr) or 'none before a complaint'} |")
    sens_md = ["| " + " | ".join(sens.columns) + " |", "|" + "---|" * len(sens.columns)]
    for _, r in sens.iterrows():
        sens_md.append("| " + " | ".join(str(v) for v in r) + " |")
    a = info["assumptions"]
    parts = [
        "# Step 3: anti-scam policies compared (test seeds)", "",
        "Synthetic data only. Test seeds "
        f"{info['test_seeds']}, never used for training or tuning. 'Scam money stopped' = share "
        "of scam rupees that never reached a cash-out, averaged over test periods.", "",
        "\n".join(lines), "",
        "![Scam money stopped per policy](money_stopped.png)", "",
        "Every policy keeps today's complaint process (the cooling-off rows add their delay on "
        "top of it), so each row shows what that policy adds.", "",
        "Following the hop: in the simulation every account after the first mule belongs to "
        "the scam ring, so the honest cost of holding those accounts is not measured. A real "
        "system would hold only the amount traced from the stopped account, for review.", "",
        "## Why tracing adds little: where scam money was when the guard first watched the mule",
        _where(s),
        "",
        "## Abuse test (troublemakers paying a busy shop while pretending to be on a call)",
        f"- Shops targeted per period: {_fmt(col('abuse_targets_total')['guard'])}; "
        f"shops that met a pause: {_fmt(col('abuse_target_accounts_paused')['guard'])} "
        "(a ~15 min pause on one outgoing transfer, released by an identity check; the shop "
        "keeps receiving money).",
        f"- Honest look-alike accounts (sellers, donation drives, landlords) per period: "
        f"{_fmt(col('lookalike_accounts_total')['guard'])}; paused: "
        f"{_fmt(col('lookalike_accounts_paused')['guard'])}. Ordinary honest accounts paused: "
        f"{_fmt(col('ordinary_accounts_paused')['guard'])}.",
        "",
        "## Key assumptions",
        "- Complaints: who reports and how late comes from `reporting:` in "
        "configs/data/v2.yaml (takeover 70% within 1-72 h; manipulation 40% within 6 h to 3 "
        f"weeks). Freezes land {a['complaint_processing_hours']} h after a complaint, or "
        "instantly if the account was already on the guard's watch list.",
        f"- Victims cancel during a cooling-off delay: takeover "
        f"{a['cooling_off']['cancel_prob']['takeover']}, manipulation "
        f"{a['cooling_off']['cancel_prob']['manipulation']}.",
        f"- Sender-side stop chance by tier: {a['sender_stop_prob']}.",
        f"- Rented real-person mule accounts pass the identity check "
        f"{info['guard']['simulation_assumptions']['rented_mule_kyc_pass']} of the time.",
        "",
        "## Sensitivity: scam money stopped (%) as the uncertain assumptions change",
        "\n".join(sens_md),
    ]
    (out / "report.md").write_text("\n".join(parts) + "\n", encoding="utf-8")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, default=Path("results/policy_comparison"))
    ap.add_argument("--quick", action="store_true")
    a = ap.parse_args(argv)
    print(json.dumps(run(a.out, a.quick), indent=2, default=float))


if __name__ == "__main__":
    main()
