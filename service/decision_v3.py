"""One decision per payment: risk model first, rules as the backup, guard on top.

Layer 1 (per payment, payer side)
    1. The rule engine always runs (microseconds, cannot fail).
    2. The saved risk model (baselines/train_risk_model.py) scores the payment. The rules decide
       alone when the model file is missing or invalid, the call fails, it takes longer than the
       latency budget, or the input is outside what the model saw in training.
    3. Rules floor: when the rules score is at least `rules_floor_from`, the tier is at least 3.
    4. Reasons: for each active risk signal, how much the model's risk drops if that one signal
       were switched off. The top ones are explained with plain-language advice.
    5. The action depends on the tier AND the main reason (e.g. no SMS OTP after a SIM change;
       no call-back to a phone that may be stolen).

Layer 2 (per receiving account, demo state)
    GuardState keeps the payments and outgoing transfers seen by this server and replays them
    through policy.receiver_guard.run_guard_v2, the same function tested and evaluated offline.
    On top of that replay (demo only, see `network()`):
      * follow the hop: when a transfer is paused, money the same account passed on earlier is
        traced, and the next account's transfers are held up to that traced amount;
      * video KYC: passing releases the account's paused transfers and clears it for the watch
        period; failing keeps its transfers paused for the cyber-cell case.
    A demo clock (`advance`) lets the dashboard jump forward ("2 hours later").

Risk score shown to people (0-100)
    The raw model output is not a fraud probability and its tier cut-offs are small numbers
    (e.g. 0.016 / 0.12 / 0.40). Showing "risk 2%" next to "blocked" looks broken, so every
    decision also gets `risk_score`, mapped piecewise so the bands always match the tier:
    0-24 approve, 25-49 extra check, 50-74 hold, 75-100 block. When the rules floor or an
    unfamiliar input raises the tier, the score is raised to the bottom of that tier's band
    and `score_note` says why.
"""
from __future__ import annotations

import os
import threading
import time
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd

from baselines.models_v2 import FEATURE_LABELS, candidates, feature_frame, predict_risk
from policy.engine import score, tier_for
from policy.receiver_guard import load_layer2_config, manipulation_bit, run_guard_v2
from sim.generate_v2 import derive_flags, load_data_config

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MODEL = ROOT / "models" / "upi-risk-v3.joblib"
TIER_NAMES = {
    "0": "Approved (UPI PIN only)",
    "1": "Step-up check",
    "2": "Hold and confirm",
    "3": "Blocked: verify another way",
}
TAKEOVER_SIGNALS = {"sim_change", "device_change", "failed_pins", "far_away", "rooted",
                    "rapid_payments", "night"}
# Rule-engine signals -> (label, advice), used when the rules decide alone.
RULE_REASONS = {
    "new_device": ("This phone was added recently",
                   "If you did not set up a new phone, someone else may be using your account."),
    "net_mobile": ("On mobile data", "Mobile data alone is normal; it adds only a little risk."),
    "net_public": ("On public Wi-Fi", "Avoid paying on public Wi-Fi."),
    "new_payee": ("First payment to this person",
                  "Check the name shown matches who you meant to pay."),
    "amt_2x_10x": ("2 to 10 times your usual amount",
                   "Large first payments are the main target of scams."),
    "amt_over_10x": ("Over 10 times your usual amount",
                     "Large first payments are the main target of scams."),
    "velocity": ("Many payments in the last hour",
                 "A burst of payments is typical of an account being drained."),
    "sim_change": ("Your SIM changed recently",
                   "If you did not change your SIM, call your operator now: it may be a SIM swap."),
    "remote": ("A screen-sharing / remote-access app is running",
               "Close AnyDesk / TeamViewer / screen share and uninstall it."),
    "far_location": ("Far from where you usually pay", "Unusual location for this account."),
    "fri_1": ("This number is flagged in DoT's fraud-risk list (medium)",
              "The receiving number has been linked to fraud reports."),
    "fri_2": ("This number is flagged in DoT's fraud-risk list (high)",
              "The receiving number has been linked to fraud reports."),
    "fri_3": ("This number is flagged in DoT's fraud-risk list (very high)",
              "The receiving number has been linked to fraud reports. Do not pay."),
}
DEFAULT_LATENCY_MS = 50.0
TIER_BANDS = {"0": (0, 24), "1": (25, 49), "2": (50, 74), "3": (75, 100)}


def tier_aligned_score(value: float, cuts: list[float], top: float) -> float:
    """Map a raw value onto 0-100 so that crossing cut k (k = tier 1, 2, 3) lands exactly on
    25 * k. Linear inside each band. `cuts` must be increasing; `top` is the largest value."""
    edges = [0.0, *cuts, max(top, cuts[-1] + 1e-9)]
    v = min(max(float(value), 0.0), edges[-1])
    for k in range(4):
        lo, hi = edges[k], edges[k + 1]
        if v < hi or k == 3:
            frac = 0.0 if hi <= lo else (v - lo) / (hi - lo)
            return 25.0 * k + 25.0 * min(max(frac, 0.0), 1.0)
    return 100.0


def score_in_band(raw_score: float, tier: str) -> int:
    """Round, then keep the number inside the band of the tier actually given."""
    lo, hi = TIER_BANDS[tier]
    return int(min(max(int(raw_score), lo), hi))


def _one_thread():
    """Limit native thread pools to 1 if threadpoolctl is installed (it comes with the ML
    extra); the service must still start without the ML extra installed."""
    try:
        from threadpoolctl import threadpool_limits
    except ImportError:
        from contextlib import nullcontext
        return nullcontext()
    return threadpool_limits(limits=1)
MANIPULATION_SIGNALS = {"on_call", "remote", "link", "qr_new_payee", "collect"}


# Each explainable signal: is it active, how to switch it off, and what to tell the payer.
@dataclass(frozen=True)
class Signal:
    key: str
    label: str
    active: callable
    off: dict
    advice: str


SIGNALS = [
    Signal("on_call", "You are on a call while paying", lambda r: r["on_call"], {"on_call": False},
           "Hang up first. Banks, police and customer care never ask you to pay to 'verify'."),
    Signal("remote", "A screen-sharing / remote-access app is running", lambda r: r["remote"],
           {"remote": False}, "Close AnyDesk / TeamViewer / screen share and uninstall it."),
    Signal("link", "The payment was opened from a link", lambda r: r["started_from"] == "link",
           {"started_from": "manual"},
           "Pay bills only inside the official app, never from an SMS or WhatsApp link."),
    Signal("qr_new_payee", "QR code that pays someone new",
           lambda r: r["started_from"] == "qr" and r["new_payee"], {"started_from": "manual"},
           "You never need to scan a QR or enter your PIN to RECEIVE money."),
    Signal("collect", "You are approving a collect request", lambda r: r["is_collect"],
           {"is_collect": False}, "Approving a collect request SENDS money. Decline if unsure."),
    Signal("new_payee", "First payment to this person", lambda r: r["new_payee"],
           {"new_payee": False}, "Check the name shown matches who you meant to pay."),
    Signal("young_payee", "The receiving account is very new",
           lambda r: r["payee_age_days"] < 60, {"payee_age_days": 900.0},
           "Scam money usually goes to freshly opened accounts."),
    Signal("amount", "Much larger than your usual payment",
           lambda r: r["amount"] / r["median"] >= 3,
           {"amount": None}, "Large first payments are the main target of scams."),
    Signal("fri", "This number is flagged in DoT's fraud-risk list (FRI)", lambda r: r["fri"] > 0,
           {"fri": 0}, "The receiving number has been linked to fraud reports."),
    Signal("sim_change", "Your SIM changed recently", lambda r: r["hours_since_sim_change"] < 72,
           {"hours_since_sim_change": 720.0},
           "If you did not change your SIM, call your operator now: it may be a SIM swap."),
    Signal("device_change", "This phone was added recently",
           lambda r: r["hours_since_device_change"] < 168, {"hours_since_device_change": 720.0},
           "If you did not set up a new phone, someone else may be using your account."),
    Signal("failed_pins", "Several wrong PIN attempts today", lambda r: r["failed_pin_24h"] >= 2,
           {"failed_pin_24h": 0}, "Repeated wrong PINs suggest someone is guessing it."),
    Signal("rapid_payments", "Many payments in the last hour", lambda r: r["txns_last_hour"] >= 4,
           {"txns_last_hour": 0}, "A burst of payments is typical of an account being drained."),
    Signal("far_away", "Far from where you usually pay", lambda r: r["distance_km"] > 100,
           {"distance_km": 3.0}, "Unusual location for this account."),
    Signal("public_network", "On public Wi-Fi", lambda r: r["network"] == "public",
           {"network": "home"}, "Avoid paying on public Wi-Fi."),
    Signal("rooted", "Phone is rooted / emulator", lambda r: r["rooted"], {"rooted": False},
           "Modified phones are often used to replay stolen credentials."),
    Signal("night", "Unusual hour (late night)", lambda r: r["hour"] < 5 or r["hour"] >= 23,
           {"hour": 14.0}, "Late-night payments are more often fraudulent."),
]


@dataclass
class LoadedModel:
    cand: object
    model: object
    meta: dict


def load_risk_model(path: str | Path | None) -> tuple[LoadedModel | None, str | None]:
    """Load the trusted model artifact. Returns (model, None) or (None, reason it failed)."""
    p = Path(path) if path else DEFAULT_MODEL
    p = p if p.is_absolute() else ROOT / p
    if not p.is_file():
        return None, f"model file not found: {p.name}"
    try:
        import joblib
        import sklearn

        art = joblib.load(p)
        if art.get("feature_schema_version") != 3:
            return None, "model file has an old feature schema; retrain it"
        if art.get("sklearn_version") != sklearn.__version__:
            return None, (f"model saved with scikit-learn {art.get('sklearn_version')}, "
                          f"server has {sklearn.__version__}; retrain it")
        cand = next(c for c in candidates() if c.name == art["candidate"])
        meta = {k: v for k, v in art.items() if k != "model"}
        return LoadedModel(cand, art["model"], meta), None
    except Exception as e:  # noqa: BLE001 - any load failure means "use the rules"
        return None, f"model file could not be loaded ({type(e).__name__})"


DEFAULT_MAX_EVENTS = 2000


@dataclass
class GuardState:
    """Payments, outgoing transfers and KYC results seen by this server (demo memory only).

    Bounded: only the most recent `max_events` payments and outgoing transfers are kept, so a
    public demo link cannot grow memory without limit and each guard replay stays fast.
    DEMO LIMITATION: payer and payee IDs come from the request. In a real deployment the payer's
    bank would set the payer identity and sign the manipulation bit; anyone can call this demo.
    """
    payments: list = field(default_factory=list)
    bits: list = field(default_factory=list)
    outflows: list = field(default_factory=list)
    kyc: dict = field(default_factory=dict)          # account -> {"result", "ts_minutes"}
    clock_offset: float = 0.0
    lock: threading.Lock = field(default_factory=threading.Lock)
    max_events: int = int(os.environ.get("UPI_DEMO_MAX_EVENTS", DEFAULT_MAX_EVENTS))

    def trim(self):
        """Drop the oldest events beyond max_events (call with the lock held)."""
        extra = len(self.payments) - self.max_events
        if extra > 0:
            del self.payments[:extra]
            del self.bits[:extra]
        extra = len(self.outflows) - self.max_events
        if extra > 0:
            del self.outflows[:extra]
        if len(self.kyc) > self.max_events:
            for k in list(self.kyc)[: len(self.kyc) - self.max_events]:
                del self.kyc[k]

    def reset(self):
        with self.lock:
            self.payments.clear()
            self.bits.clear()
            self.outflows.clear()
            self.kyc.clear()
            self.clock_offset = 0.0


class DecisionEngine:
    def __init__(self, rules_policy, model_path: str | Path | None = None):
        self.rules = rules_policy               # callable returning current PolicyState
        self.data_cfg = load_data_config()
        self.l2 = load_layer2_config()
        self.model, self.model_error = load_risk_model(
            model_path or os.environ.get("UPI_RISK_MODEL"))
        self.guard = GuardState()
        self.t0 = time.time()
        self._warm_up()

    def _warm_up(self) -> None:
        """Run the model a few times at start-up. The first prediction is much slower (the
        library loads code and starts threads); without this, the first payment after every
        restart would exceed the latency budget and fall back to the rules."""
        if self.model is None:
            return
        neutral = {"amount": 400.0, "median": 400.0, "network": "home", "new_payee": False,
                   "fri": 0, "hour": 14.0, "hours_since_sim_change": 720.0,
                   "hours_since_device_change": 720.0, "txns_last_hour": 0,
                   "payee_age_days": 900.0, "account_age_days": 1200.0, "is_collect": False,
                   "on_call": False, "remote": False, "rooted": False, "failed_pin_24h": 0,
                   "distance_km": 3.0, "started_from": "manual"}
        try:
            for _ in range(3):
                self._risk([neutral])
                self._risk([neutral] * 8)        # the reasons step scores several variants
        except Exception as e:  # noqa: BLE001 - a broken model means "use the rules"
            self.model, self.model_error = None, f"model failed its warm-up ({type(e).__name__})"

    # ------------------------------------------------------------------ helpers
    def info(self) -> dict:
        m = self.model.meta if self.model else {}
        return {"model_loaded": self.model is not None, "model_error": self.model_error,
                "model_version": m.get("model_version"), "candidate": m.get("candidate"),
                "tier_thresholds": m.get("tier_thresholds"),
                "latency_budget_ms": self.latency_budget_ms,
                "rules_floor_from": m.get("rules_floor_from", 70), "tier_names": TIER_NAMES,
                "tier_bands": {t: list(b) for t, b in TIER_BANDS.items()},
                "guard": self.guard_settings()}

    def guard_settings(self) -> dict:
        g, h = self.l2.receiver_guard, self.l2.outflow_hold
        return {"score": g.score_threshold, "payers": g.min_flagged_payers,
                "share": g.min_flagged_share, "full_weight_amount": g.full_weight_amount,
                "half_life_hours": g.half_life_hours, "lookback_hours": g.lookback_hours,
                "watch_hours": h.watch_hours, "window_hours": h.window_hours,
                "pass_through": h.min_pass_through, "min_amount": h.min_amount}

    def _frame(self, rec: dict) -> pd.DataFrame:
        df = pd.DataFrame([rec])
        df["ratio"] = df["amount"] / df["median"]
        return derive_flags(df, self.data_cfg.derive)

    def _risk(self, rows: list[dict]) -> np.ndarray:
        df = pd.concat([self._frame(r) for r in rows], ignore_index=True)
        # One payment is tiny work: extra threads only add start-up jitter on a busy machine.
        with _one_thread():
            return predict_risk(self.model.cand, self.model.model, df)

    @property
    def latency_budget_ms(self) -> float:
        """UPI_MODEL_LATENCY_MS overrides the budget saved with the model (default 50 ms)."""
        env = os.environ.get("UPI_MODEL_LATENCY_MS")
        if env:
            return float(env)
        return float(self.model.meta.get("latency_budget_ms", DEFAULT_LATENCY_MS)
                     if self.model else DEFAULT_LATENCY_MS)

    def _unfamiliar(self, df: pd.DataFrame) -> list[str]:
        ranges = self.model.meta.get("input_ranges", {})
        X = feature_frame(df, self.model.cand.features).iloc[0]
        return [FEATURE_LABELS.get(f, f) for f, (lo, hi) in ranges.items()
                if not lo <= X[f] <= hi]

    def now_minutes(self) -> float:
        """Demo clock in minutes: real time since start plus any jumps made with advance()."""
        return (time.time() - self.t0) / 60.0 + self.guard.clock_offset

    def _now_locked(self) -> float:
        """Demo 'now' (lock held): never before the latest event, since stories may send
        events with their own simulated times."""
        gs = self.guard
        return max([self.now_minutes()] + [e["ts_minutes"] for e in gs.payments + gs.outflows]
                   + [k["ts_minutes"] for k in gs.kyc.values()])

    def advance(self, minutes: float) -> float:
        with self.guard.lock:
            # jump from the demo's "now" (which may already be ahead of real time)
            self.guard.clock_offset += self._now_locked() - self.now_minutes() + float(minutes)
            return self._now_locked()

    # ------------------------------------------------------------------ the decision
    def decide(self, rec: dict) -> dict:
        df = self._frame(rec)
        pol = self.rules()
        r_score, breakdown = score(df.iloc[0].to_dict(), pol.weights, pol.cap, pol.bands)
        r_tier = tier_for(r_score, pol.base_thresholds, pol.shift)
        floor = self.model.meta.get("rules_floor_from", 70) if self.model else 70
        rules_part = {"score": int(r_score), "tier": r_tier,
                      "breakdown": [{"signal": n, "points": p} for n, p in breakdown]}

        risk, decided_by, fallback = None, "model", None
        if self.model is None:
            decided_by, fallback = "rules", self.model_error
        else:
            t = time.perf_counter()
            try:
                risk = float(self._risk([rec])[0])
                ms = (time.perf_counter() - t) * 1000
                if ms > self.latency_budget_ms:
                    risk, decided_by, fallback = None, "rules", f"model too slow ({ms:.0f} ms)"
            except Exception as e:  # noqa: BLE001
                decided_by, fallback = "rules", f"model error ({type(e).__name__})"
            if risk is not None:
                odd = self._unfamiliar(df)
                if len(odd) >= 2:
                    decided_by = "model + rules (unfamiliar input)"
                    fallback = "unusual values: " + ", ".join(odd[:3])

        if risk is None:
            tier = r_tier
        else:
            thr = self.model.meta["tier_thresholds"]
            tier = "0"
            for t in ("1", "2", "3"):
                if risk >= thr[t]:
                    tier = t
            if decided_by.startswith("model + rules"):
                tier = max(tier, r_tier)
            if r_score >= floor and tier != "3":
                tier, decided_by = "3", "model + rules floor"

        if risk is None:
            raw = tier_aligned_score(r_score, [float(t) for t in pol.thresholds], float(pol.cap))
            raw_tier = r_tier
        else:
            raw = tier_aligned_score(risk, [thr[t] for t in ("1", "2", "3")], 1.0)
            raw_tier = "0"
            for t in ("1", "2", "3"):
                if risk >= thr[t]:
                    raw_tier = t
        note = None
        if tier > raw_tier:
            note = ("raised: the rules score is at the rules floor"
                    if decided_by == "model + rules floor" else
                    "raised: unusual input, the stricter of model and rules is used")
        risk_score = score_in_band(raw, tier)

        all_reasons = self._reasons(rec, risk, breakdown)
        reasons = all_reasons[:3]
        kind = self._evidence_kind(all_reasons, rec)
        thr = self.model.meta["tier_thresholds"] if self.model else None
        bit = 0
        if risk is not None:
            bit = int(manipulation_bit(df, np.array([risk]), self.l2.manipulation_bit, thr)[0])
        return {"tier": tier, "tier_name": TIER_NAMES[tier], "decided_by": decided_by,
                "fallback_reason": fallback,
                "risk": None if risk is None else round(risk, 4),
                "risk_score": risk_score, "score_note": note,
                "rules": rules_part, "reasons": reasons,
                "evidence": kind,
                "action": self._action(tier, kind, rec), "manipulation_bit": bit,
                "model_version": self.model.meta.get("model_version") if self.model else None}

    def _reasons(self, rec: dict, risk: float | None, breakdown) -> list[dict]:
        """All active reasons, strongest first (callers show the top 3)."""
        active = [s for s in SIGNALS if s.active(rec)]
        if risk is None:                    # rules decided: explain with rule points
            keys = {"new_device": "device_change", "far_location": "far_away",
                    "velocity": "rapid_payments", "net_public": "public_network",
                    "amt_2x_10x": "amount", "amt_over_10x": "amount",
                    "fri_1": "fri", "fri_2": "fri", "fri_3": "fri"}
            out = []
            for n, p in sorted(breakdown, key=lambda x: -x[1]):
                label, advice = RULE_REASONS.get(n, (n, "Check this payment carefully."))
                out.append({"key": keys.get(n, n), "label": label, "impact": float(p),
                            "unit": "rule points", "advice": advice})
            return out
        if not active:
            return []
        variants = []
        for s in active:
            v = dict(rec)
            for k, val in s.off.items():
                v[k] = rec["median"] if (k == "amount" and val is None) else val
            variants.append(v)
        without = self._risk(variants)
        rows = [{"key": s.key, "label": s.label, "impact": round(float(risk - w) * 100, 1),
                 "unit": "risk points", "advice": s.advice}
                for s, w in zip(active, without, strict=True)]
        rows = [r for r in rows if r["impact"] > 0.05] or rows
        return sorted(rows, key=lambda r: -r["impact"])

    @staticmethod
    def _evidence_kind(reasons: list[dict], rec: dict) -> str:
        """'manipulation' (someone is talking the payer into it), 'takeover' (someone else is
        using the account) or 'general', judged from ALL active reasons, not only the top one."""
        manip = sum(r["impact"] for r in reasons if r["key"] in MANIPULATION_SIGNALS)
        take = sum(r["impact"] for r in reasons if r["key"] in TAKEOVER_SIGNALS)
        if manip == take == 0:
            if any(r["key"] in MANIPULATION_SIGNALS for r in reasons):
                return "manipulation"
            return "takeover" if any(r["key"] in TAKEOVER_SIGNALS for r in reasons) else "general"
        return "manipulation" if manip >= take else "takeover"

    def _action(self, tier: str, kind: str, rec: dict) -> dict:
        sim_recent = rec["hours_since_sim_change"] < 72
        if tier == "0":
            return {"title": "Payment approved", "steps": ["Enter your UPI PIN as usual."]}
        if tier == "1":
            how = ("Confirm with your fingerprint / face (SMS OTP is skipped because your SIM "
                   "changed recently)." if sim_recent else
                   "Confirm with your fingerprint / face, or the OTP we send.")
            return {"title": "One extra check", "steps": [how]}
        if tier == "2":
            return {"title": "Payment on hold",
                    "steps": ["We paused this payment for a few minutes. Read the warning "
                              "below before confirming.",
                              "A copy of this alert goes to your registered email and other "
                              "devices.",
                              "If anyone is telling you to pay right now, cancel."]}
        if kind == "manipulation":
            return {"title": "Payment blocked: this looks like a scam",
                    "steps": ["This payment matches a scam pattern. It has not been sent.",
                              "Hang up and close any screen-sharing app.",
                              "You can retry after a cooling-off period, from your own app.",
                              "If you already paid someone like this, call 1930 now."]}
        return {"title": "Payment blocked: we could not confirm it is you",
                "steps": ["We do not trust this phone right now (recent SIM / device change "
                          "or unusual activity). No call-back to this number.",
                          "Verify through net banking on another device or at your branch.",
                          "If your phone was lost or your SIM stopped working, call 1930 and "
                          "your operator."]}

    # ------------------------------------------------------------------ layer 2 (demo memory)
    def record_payment(self, rec: dict, payer: str, payee: str, bit: int,
                       ts: float | None = None, tier: str = "0",
                       risk_score: int | None = None) -> dict:
        with self.guard.lock:
            self.guard.payments.append({"payer_id": payer, "payee_id": payee,
                                        "ts_minutes": self._now_locked() if ts is None else ts,
                                        "amount": float(rec["amount"]), "tier": tier,
                                        "risk_score": risk_score,
                                        # a blocked payment (tier 3) never reaches the payee
                                        "delivered": tier != "3"})
            self.guard.bits.append(int(bit))
            self.guard.trim()
        return self.account_status(payee)

    def record_outflow(self, account: str, amount: float, ts: float | None = None,
                       to_account: str | None = None) -> dict:
        with self.guard.lock:
            self.guard.outflows.append({"account": account, "amount": float(amount),
                                        "ts_minutes": self._now_locked() if ts is None else ts,
                                        "to_account": to_account})
            self.guard.trim()
            net = self._network_locked()
        last = net["transfers"][-1]
        status = self.account_status(account)
        return {**status, "transfer_paused": last["paused"], "pass_through": last["pass_through"],
                "hold_reason": last["hold_reason"], "held_amount": last["held_amount"]}

    def record_kyc(self, account: str, result: str, ts: float | None = None) -> dict:
        """Video-KYC outcome for an account: 'pass' releases its paused transfers and clears it
        for the watch period; 'fail' keeps transfers paused for the cyber-cell case."""
        if result not in ("pass", "fail"):
            raise ValueError("result must be 'pass' or 'fail'")
        with self.guard.lock:
            self.guard.kyc[account] = {"result": result,
                                       "ts_minutes": self._now_locked() if ts is None else ts}
            self.guard.trim()
        return self.account_status(account)

    def _replay(self):
        """Run the guard on payments that actually arrived (blocked ones moved no money).
        `incoming` keeps the positions of self.guard.payments as its index."""
        pay = pd.DataFrame(self.guard.payments,
                           columns=["payer_id", "payee_id", "ts_minutes", "amount", "delivered"])
        keep = pay["delivered"].fillna(True).astype(bool).to_numpy()
        bits = np.array(self.guard.bits, dtype=int)[keep] if len(pay) else np.array([], int)
        out = pd.DataFrame(self.guard.outflows, columns=["account", "ts_minutes", "amount"])
        return run_guard_v2(pay[keep], bits, out,
                            self.l2.receiver_guard, self.l2.outflow_hold)

    def network(self) -> dict:
        with self.guard.lock:
            return self._network_locked()

    def _network_locked(self) -> dict:
        """Everything the dashboard draws: accounts with their guard state, payments with their
        bit, and transfers with pause / trace / KYC outcome. Call with the lock held."""
        g, h = self.l2.receiver_guard, self.l2.outflow_hold
        pays, outs, kyc = self.guard.payments, self.guard.outflows, self.guard.kyc
        now = self._now_locked()
        watch_len = h.watch_hours * 60.0
        window = h.window_hours * 60.0
        if pays or outs:
            inc, og = self._replay()
        else:
            inc = pd.DataFrame(columns=["guard_score", "flagged_payers", "flagged_share",
                                        "starts_watch", "watched"])
            og = pd.DataFrame(columns=["watched", "pass_through", "paused"])

        # ---- incoming payments, and when each account's watch started / ends
        payments, watch = [], {}           # account -> {"since", "until"}
        blocked_row = {"guard_score": 0.0, "flagged_payers": 0, "flagged_share": 0.0,
                       "starts_watch": False}
        prev: dict = {}                    # account -> its last guard row (for blocked rows)
        for i, (p, b) in enumerate(zip(pays, self.guard.bits, strict=True)):
            delivered = p.get("delivered", True)
            r = inc.loc[i] if delivered else prev.get(p["payee_id"], blocked_row)
            if delivered:
                prev[p["payee_id"]] = r
            tripped = delivered and (r["guard_score"] >= g.score_threshold
                       and r["flagged_payers"] >= g.min_flagged_payers
                       and r["flagged_share"] >= g.min_flagged_share)
            if tripped:
                w = watch.get(p["payee_id"])
                if w is None or w["until"] < p["ts_minutes"]:
                    watch[p["payee_id"]] = {"since": p["ts_minutes"],
                                            "until": p["ts_minutes"] + watch_len}
                else:
                    w["until"] = p["ts_minutes"] + watch_len
            payments.append({"id": f"p{i}", "from": p["payer_id"], "to": p["payee_id"],
                             "amount": p["amount"], "ts_minutes": round(p["ts_minutes"], 2),
                             "bit": int(b), "tier": p.get("tier", "0"),
                             "delivered": delivered,
                             "risk_score": p.get("risk_score"),
                             "guard_score": round(float(r["guard_score"]), 2),
                             "flagged_payers": int(r["flagged_payers"]),
                             "flagged_share": round(float(r["flagged_share"]), 2),
                             "starts_watch": bool(delivered and r["starts_watch"])})

        # ---- outgoing transfers in time order: guard pause, KYC, follow the hop
        order = sorted(range(len(outs)), key=lambda j: (outs[j]["ts_minutes"], j))
        transfers: list[dict | None] = [None] * len(outs)
        traced_left: dict = defaultdict(float)       # account -> traced rupees still to hold
        traced_from: dict = defaultdict(set)
        for j in order:
            o = outs[j]
            acct, t, amt = o["account"], o["ts_minutes"], o["amount"]
            k = kyc.get(acct)
            paused = bool(og["paused"].iloc[j])
            reason = "guard: watched account passing money straight through" if paused else None
            held, released = (amt if paused else 0.0), False
            if k and k["result"] == "pass":
                if paused and t <= k["ts_minutes"]:
                    released = True                      # paused, then released by video KYC
                elif t > k["ts_minutes"] and t <= k["ts_minutes"] + watch_len:
                    paused, reason, held = False, None, 0.0  # cleared for the watch period
            if k and k["result"] == "fail" and t >= k["ts_minutes"] and amt >= h.min_amount:
                paused, held = True, amt
                reason = "video KYC failed: transfers stay paused for the cyber-cell case"
            if not paused and traced_left[acct] > 0 and not (
                    k and k["result"] == "pass" and t > k["ts_minutes"]):
                held = min(amt, traced_left[acct])
                traced_left[acct] -= held
                paused = True
                reason = ("follow the hop: money traced from "
                          + ", ".join(sorted(traced_from[acct])) + " is held")
            if paused and k and k["result"] == "pass" and t <= k["ts_minutes"]:
                released = True
            transfers[j] = {"id": f"t{j}", "from": acct, "to": o.get("to_account"),
                            "amount": amt, "ts_minutes": round(t, 2),
                            "pass_through": round(float(og["pass_through"].iloc[j]), 2),
                            "watched": bool(og["watched"].iloc[j]),
                            "paused": paused and not released, "was_paused": paused,
                            "released": released, "hold_reason": reason,
                            "held_amount": round(held, 2) if paused else 0.0, "traced": False}
            # a pause by the guard or by failed KYC: trace what this account already passed on
            if paused and not released and not reason.startswith("follow"):
                for q in order:
                    prev = transfers[q]
                    if (prev is None or q == j or prev["from"] != acct or prev["paused"]
                            or prev["traced"] or not prev["to"] or t - prev["ts_minutes"] > window):
                        continue
                    prev["traced"] = True
                    traced_left[prev["to"]] += prev["amount"]
                    traced_from[prev["to"]].add(acct)

        # ---- accounts
        names: list[str] = []
        for p in pays:
            names += [p["payer_id"], p["payee_id"]]
        for o in outs:
            names += [o["account"]] + ([o["to_account"]] if o.get("to_account") else [])
        names = list(dict.fromkeys(names))
        accounts = []
        for a in names:
            ins = [p for p in payments if p["to"] == a and p["delivered"]]
            sent_out = [t for t in transfers if t["from"] == a]
            last = ins[-1] if ins else None
            w = watch.get(a)
            k = kyc.get(a)
            watched_now = bool(w and w["since"] <= now <= w["until"])
            held_total = sum(t["held_amount"] for t in sent_out if t["paused"])
            if k and k["result"] == "fail":
                status = "kyc_failed"
            elif held_total > 0 and any(t["paused"] and not t["hold_reason"].startswith("follow")
                                        for t in sent_out):
                status = "paused"
            elif held_total > 0 or traced_left.get(a, 0) > 0:
                status = "traced"
            elif k and k["result"] == "pass" and now <= k["ts_minutes"] + watch_len:
                status = "kyc_cleared"
            elif watched_now:
                status = "watched"
            else:
                status = "normal"
            got = sum(p["amount"] for p in ins) + sum(
                t["amount"] for t in transfers if t["to"] == a and not t["paused"])
            gone = sum(t["amount"] for t in sent_out if not t["paused"])
            accounts.append({
                "id": a, "status": status, "watched": watched_now,
                "watch_since": None if not w else round(w["since"], 2),
                "watch_until": None if not w else round(w["until"], 2),
                "guard_score": last["guard_score"] if last else 0.0,
                "flagged_payers": last["flagged_payers"] if last else 0,
                "flagged_share": last["flagged_share"] if last else 0.0,
                "payments_in": len(ins), "received": round(got, 2), "sent": round(gone, 2),
                "held": round(held_total, 2),
                "traced_to_hold": round(traced_left.get(a, 0.0), 2),
                "traced_from": sorted(traced_from.get(a, set())),
                "kyc": k["result"] if k else None})
        return {"now_minutes": round(now, 2), "settings": self.guard_settings(),
                "accounts": accounts, "payments": payments, "transfers": transfers}

    def account_status(self, account: str) -> dict:
        net = self.network()
        a = next((x for x in net["accounts"] if x["id"] == account), None)
        g = self.l2.receiver_guard
        th = {"score": g.score_threshold, "payers": g.min_flagged_payers,
              "share": g.min_flagged_share, "pass_through": self.l2.outflow_hold.min_pass_through}
        if a is None:
            return {"account": account, "payments": 0, "flagged_payers": 0,
                    "guard_score": 0.0, "flagged_share": 0.0, "watched": False,
                    "status": "normal", "thresholds": th}
        return {"account": account, "payments": a["payments_in"],
                "flagged_payers": a["flagged_payers"], "guard_score": a["guard_score"],
                "flagged_share": a["flagged_share"], "watched": a["watched"],
                "status": a["status"], "thresholds": th}
