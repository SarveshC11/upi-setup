# Model v2: new data generator and model benchmark

This adds a new synthetic data generator and a benchmark that compares candidate models
fairly. It does **not** change the live service yet; the hybrid decision (model + rules
floor + explanations) is the next step and will use the winner chosen here.

Everything is synthetic. Numbers in `configs/data/v2.yaml` are assumptions for a research
demo, not facts about real UPI traffic.

## Why a new generator

The v1 generator draws every signal independently, inside narrow ranges per attack type.
Any realistic combination it rarely produces (for example a stolen phone sending 180x the
usual amount with a burst of payments) is unseen territory, and the model guesses.

Data v2 changes that:

| Change | Why |
|---|---|
| Rows come from **scenarios** (stories), not independent coin flips | Signals move together as they do in a real incident |
| **Hard genuine cases**: big deposits to new payees, new phones, travel, paying while on a call, night owls | So the model learns what false alarms look like |
| **11 new signals**: hour, hours since SIM change, hours since device change, payments in the last hour, payee account age, payer account age, collect request, on a call, rooted/emulator device, failed PINs in 24 h, distance from usual place | More evidence per payment; these are what fraud teams commonly look at |
| Old flags (new_device, sim_change, velocity, far_location) are **derived** from the raw numbers | The rule engine and the model always see the same payment |
| **Realistic class balance** (attack share 1%, configurable) | Fixed per-type counts made attacks look common |
| **Imperfect detectors** (`coverage`) and **label noise** (unreported fraud) | Real data is messy |
| **Evasive attackers** (10% in normal data; 100% in the stress test) | Tests whether the model only learned easy giveaways |
| Separate **train / validation / test** seeds | Thresholds, calibration and model choice never touch test seeds |
| The hand-added 80/20 "high-value new payee" rows are gone | They patched one corner and distorted the rest |

## Files

| Path | What it does |
|---|---|
| `configs/data/v2.yaml` | All generator numbers: scenarios, attack stories, coverage, noise, seeds |
| `sim/generate_v2.py` | `load_data_config()`, `generate_v2(cfg, seed, evasive=False)`, `split_v1()` |
| `baselines/models_v2.py` | Feature set, monotonic directions, plain-language labels, the candidate models |
| `eval/benchmark_models.py` | Runs the benchmark and writes `results/benchmark_v2/` |
| `tests/test_generate_v2.py`, `tests/test_models_v2.py` | Determinism, derived flags, attack signatures, evasive mode, monotonicity |
| `pyproject.toml` | New optional extra `bench` (LightGBM, XGBoost) |
| `configs/model/risk_v3.yaml` | Which model to save, tier budgets, rules floor, latency budget |
| `baselines/train_risk_model.py` | Trains the chosen model and saves `models/upi-risk-v3.joblib` + `.json` |
| `tests/test_train_risk_model.py` | Saved file contents, tier budgets, config validation |

## Run it

macOS / Linux (Terminal):

```bash
python3 -m venv .venv
source .venv/bin/activate            # every new Terminal window
python -m pip install -e ".[dev,ml,bench]"
python -m pytest tests/test_generate_v2.py tests/test_models_v2.py
python -m eval.benchmark_models --out results/benchmark_v2          # full, ~12-20 min
python -m eval.benchmark_models --out results/bench_quick --quick   # smoke test, ~1-2 min
open results/benchmark_v2/report.md
```

If LightGBM fails to import on a Mac, run `brew install libomp`.

Windows (PowerShell): use `py -3.12 -m venv .venv` and `.\.venv\Scripts\Activate.ps1`, and
backslashes in paths; the other commands are the same.

To look at the data in a spreadsheet:

```bash
python -c "from sim.generate_v2 import load_data_config, generate_v2; generate_v2(load_data_config(), 1).to_csv('sample_seed1.csv', index=False)"
```

Outputs in the `--out` folder: `report.md` (start here), `summary.csv`,
`per_type_recall_at_5pct.csv`, `leave_one_type_out.csv`, `hybrid_floor.csv`, `presets.csv`,
`calibration_winner.csv`, `run_info.json` (seeds, versions, git commit, config hash).

## Step 1a changes (scam types and how payments start)

- **New signal `started_from`**: `manual` (picked a contact or typed a UPI ID), `qr` (scanned
  a QR code) or `link` (tapped a payment link). Most honest shop payments start from a QR, so
  the model is not forced to treat QR as risky; a link can only add risk.
- **New scam stories**: `qr_scam` ("scan to receive money"), `fake_care` (fake helpline,
  "pay a fee for your refund") and `phishing_link` (fake KYC / electricity / parcel SMS).
- **`collect` now means a fake *merchant* collect request**: NPCI stopped person-to-person
  collect requests from 1 October 2025.
- **New honest story `bill_link`**: genuine payment links, so links are not fraud-only.
- **Attack categories**: each attack type is `takeover` (SIM swap, stolen phone, replay) or
  `manipulation` (the victim is tricked into paying). The mix is 18% takeover / 82%
  manipulation, following RBI's statement that account takeover is now rare and most fraud is
  authorised push payment. The report shows recall for each category separately.
- Attack share raised from 1% to 1.5% so each of the 8 attack types has enough examples.
- Model features gain `started_qr` and `started_link`; the saved model's
  `feature_schema_version` is now 3, so retrain any saved model file.

## Step 1b changes (who pays whom, and when)

Every row now has `payer_id`, `payee_id` (receiving account), `ring_id` (attacks only, else
-1) and `ts_minutes` (minutes from the start of a simulated `network.days`-day period; its time
of day always matches the `hour` signal). Settings live under `network:` in
`configs/data/v2.yaml`.

- **Honest payments** go to a pool of receiving accounts with Zipf popularity, so some busy
  shops receive many payments a day. This matters later: a counter on receiving accounts must
  not freeze a busy chai stall just because some of its customers paid while on a call.
- **Scam rings**: the victims of each attack type are split into mule accounts (median about 6
  victims each). Each mule is active for 0.5 to 5 days, and a ring burns through 1 to 3 mules
  one after another.
- **One age and one FRI per receiving account**, copied from its first payment, instead of a
  fresh random value per row.
- **Rented old accounts**: 30% of mules get an age of 1 to 8 years. This removes the "young
  receiving account" clue for those rings and is the blind spot that the receiving-account
  counter (later steps) is meant to cover.
- IDs are shuffled, so a `payee_id` says nothing about whether the account is a mule. Code
  must never use `ring_id` or `kind` for decisions; they are labels for evaluation only.

Simplifications to remember: `new_payee` is still drawn per payment rather than from each
payer's own history, and mules only receive scam money (no mixed use).

## Step 1c changes (onward hops, late reporting, abusers)

These are what the later policy simulation needs; none of them are model inputs.

- **Late or no reporting** (`reporting:` in the config). Each scam row gets `reported` and
  `report_delay_hours`. Defaults: takeover victims report 70% of the time within 1 to 72 hours;
  manipulated victims report 40% of the time, 6 hours to 3 weeks later. These are assumptions:
  the policy comparison will test a range. Honest rows are never reported.
- **Onward hops** (`hops:`). `generate_hops(cfg, df, seed)` returns a separate table of
  mule-to-next-account transfers: each scam payment is forwarded 1 to 3 times, 2 to 90 minutes
  apart, losing a few percent each hop, and the last hop is `CASHOUT`. It is separate from the
  payments frame because these transfers are not victim payments and must not train the model.
- **Abusers** (`abuse:`). A small genuine scenario, `abuse_freeze`, makes tiny payments to a
  new payee while on a call. The generator groups them 8 at a time and aims each group at one
  of the 50 busiest honest shops within a 60-minute window. They are labelled genuine (no money
  is stolen); they exist to test that a receiving-account counter cannot be used to freeze an
  innocent shop.
- A test checks that no label column (`kind`, `label`, `attack_type`, `attack_category`,
  `scenario`, `evasive`, `reported`, `report_delay_hours`, `ring_id`, IDs, `u`) is ever a model
  feature.

## Train and save the chosen model

```bash
python -m baselines.train_risk_model          # about 10 seconds
```

This trains `histgb_monotonic` on the train seeds and writes two files:

- `models/upi-risk-v3.joblib`: the model plus everything the app needs (tier thresholds,
  rules-floor setting, latency budget, the input ranges seen in training).
- `models/upi-risk-v3.json`: the same information without the model, readable by people.

Settings live in `configs/model/risk_v3.yaml`. Tier thresholds are set on the validation
seeds so that at most 5% of honest payments get any check, 1% reach "hold" and 0.2% reach
"block". Change those budgets there, then retrain.

The model file only works with the exact scikit-learn version it was saved with, so train
it on the machine (or in the Docker build) that will serve it rather than copying it around.
Joblib files run code when loaded: only load model files you made yourself.

## How the benchmark is judged

Accuracy is meaningless when 99% of payments are genuine (always saying "genuine" is 99%
accurate), so the benchmark reports:

- **Average precision (PR-AUC)**: how well attacks rank above genuine payments. Main metric.
- **Recall at a friction budget**: the threshold is set on validation so that 1% or 5% of
  genuine payments get an extra check; we then measure what share of attacks is caught.
- **Value caught**: the share of attacked rupees caught at the 5% budget.
- **Evasive stress test**: the same, when every attacker hides what they can.
- **Leave one attack type out**: retrain without one attack type and see how much of that
  never-seen type is still caught.
- **Monotonic violations**: switch one risk signal on (new payee, remote app, SIM change
  2 h ago, +5 payments, +3 failed PINs, 500 km away, ...) and count how often the score
  goes **down**. A model that does this is hard to defend and can be gamed.
- **Latency** for a single payment, and **calibration** of the winner.

### Rules as a floor

The deployed decision will be `final = max(model risk, rules risk)` with a choice of when the
rules may override. `floor from N` means the rules override only when their own score is at
least N points: 0 = always take the higher of the two, 50 = rule tier 2 or 3, 70 = tier 3 only.
The benchmark scores every model with every floor and selects the winner on **validation**
seeds (test seeds are never used for the choice):

1. Only systems that **never lowered the score** when a risk signal was switched on are
   eligible (`monotonic_violation_rate == 0`, all v2 features).
2. Among those, the highest validation average precision wins.

Unconstrained models are slightly more accurate (about 0.02 AP on validation) but can lower
a payment's risk when it becomes more suspicious. In a live demo, or to an attacker, that
looks broken, so we accept the small accuracy cost. The report still names the best system
of any kind and the gap. With the default config the full run picks `histgb_monotonic` with
the rules floor from 70 points. The `--quick` run uses about 160 attack examples, so it can
pick a different (statistically tied) monotonic model; use the full run for decisions.

The rules always run (they take microseconds). If the model is missing, errors, is too slow,
or the input is outside its training range, the rules decide alone.

## Limitations

- The model is trained and tested on data from the same simulator family. Good numbers mean
  "it learned the simulator well", not "it will catch real fraud".
- The v1 rule engine only uses the 10 old signals, so it is at a disadvantage on v2 data.
- The attack stories, the hard genuine cases and the evasive behaviour are our assumptions.
  The leave-one-type-out and evasive results are the honest measure of how far they carry.
